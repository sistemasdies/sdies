from datetime import timedelta

from django.db import transaction
from django.db.models import Max, Q
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounting.models import Comprobante, MoviCont
from apps.accounting.views.movicont_views import importar_registros
from apps.banking.models import BorradorImportacion
from apps.banking.serializers.serializers import BorradorImportacionSerializer
from apps.core.views import HardDeleteMixin

# Minutos sin actividad tras los cuales el borrador deja de considerarse
# "en curso" y otro usuario puede retomarlo.
BLOQUEO_MINUTOS = 30


class _Bloqueado(Exception):
    def __init__(self, nombre):
        self.nombre = nombre
        super().__init__(f'El extracto ya está en curso por {nombre}.')


class _ErroresImportacion(Exception):
    def __init__(self, resultado):
        self.resultado = resultado
        super().__init__('Hay líneas con error.')


def _bloqueo_vencido(draft):
    if draft.estado != BorradorImportacion.Estado.EN_CURSO:
        return True
    if not draft.inicio_bloqueo:
        return True
    return timezone.now() - draft.inicio_bloqueo > timedelta(minutes=BLOQUEO_MINUTOS)


def _datos_vacios(datos):
    """Un estado sin filas no representa un borrador real.

    Se usa para no crear borradores vacíos ni sobrescribir con un estado sin
    movimientos (por ejemplo, el autosave que corre al entrar a la pantalla
    antes de cargar el CSV).
    """
    return not (datos or {}).get('filas')


def _numerar(registros):
    """Asigna números de comprobante al momento de exportar.

    Agrupa las líneas por el ``num_comprob`` que envía el frontend (que actúa
    como identificador del movimiento) y asigna números secuenciales nuevos por
    comprobante. Debe ejecutarse dentro de una transacción con el comprobante
    bloqueado para evitar colisiones entre exportaciones simultáneas.
    """
    grupos = []
    indice = {}
    for r in registros:
        cod = str(r.get('cod_comprob') or '').strip()
        clave = str(r.get('num_comprob'))
        gkey = (cod, clave)
        if gkey not in indice:
            indice[gkey] = len(grupos)
            grupos.append((cod, []))
        grupos[indice[gkey]][1].append(r)

    siguientes = {}
    resultado = []
    for cod, lineas in grupos:
        if cod not in siguientes:
            max_num = MoviCont.all_objects.filter(
                cod_comprob_id=cod).aggregate(m=Max('num_comprob'))['m'] or 0
            siguientes[cod] = max_num
        siguientes[cod] += 1
        num = siguientes[cod]
        for item, linea in enumerate(lineas, start=1):
            nueva = dict(linea)
            nueva['num_comprob'] = num
            nueva['item_comprob'] = item
            resultado.append(nueva)
    return resultado


class BorradorImportacionViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    """Borradores de importación de extracto bancario.

    Clave lógica: ``(cuenta_banco, periodo)``. El borrado es físico.
    """
    serializer_class = BorradorImportacionSerializer
    permission_classes = [IsAuthenticated]
    module = 'comprobantes'
    http_method_names = ['get', 'post', 'delete']

    def get_queryset(self):
        qs = BorradorImportacion.objects.all()
        p = self.request.query_params
        cuenta = p.get('cuenta_banco') or p.get('cuenta')
        periodo = p.get('periodo')
        estado = p.get('estado')
        if cuenta:
            qs = qs.filter(cuenta_banco_id=cuenta)
        if periodo:
            qs = qs.filter(periodo=periodo)
        if estado == 'activos':
            qs = qs.filter(estado__in=[
                BorradorImportacion.Estado.BORRADOR,
                BorradorImportacion.Estado.EN_CURSO])
        elif estado:
            qs = qs.filter(estado=estado)
        return qs.select_related('cuenta_banco', 'en_curso_por')

    # ── Autosave / bloqueo ───────────────────────────────────────────────────
    def _adquirir(self, request, datos=None, crear_si_no_existe=True):
        """Crea o actualiza el borrador activo y toma el bloqueo.

        Con ``crear_si_no_existe=False`` (usado al reanudar) no se crea un
        borrador nuevo: si no existe se devuelve ``(None, False)``. Tampoco se
        crea un borrador vacío ni se sobrescribe con datos sin filas.
        """
        cuenta = (request.data.get('cuenta_banco') or '').strip()
        periodo = (request.data.get('periodo') or '').strip()
        if not cuenta or not periodo:
            return None, False

        with transaction.atomic():
            # No usar select_related aquí: con FOR UPDATE PostgreSQL no permite
            # bloquear el lado nulable de un LEFT JOIN (en_curso_por).
            draft = (BorradorImportacion.objects.select_for_update()
                     .filter(cuenta_banco_id=cuenta, periodo=periodo,
                             estado__in=[BorradorImportacion.Estado.BORRADOR,
                                         BorradorImportacion.Estado.EN_CURSO])
                     .first())
            if draft and draft.en_curso_por_id \
                    and draft.en_curso_por_id != request.user.id \
                    and not _bloqueo_vencido(draft):
                raise _Bloqueado(draft.en_curso_por.NameUser or 'otro usuario')

            if draft:
                # Nunca reemplazar un borrador con movimientos por un estado
                # vacío (evita que una sesión recién abierta lo borre).
                if datos is not None and not (
                        _datos_vacios(datos) and not _datos_vacios(draft.datos)):
                    draft.datos = datos
                draft.estado = BorradorImportacion.Estado.EN_CURSO
                draft.en_curso_por = request.user
                draft.inicio_bloqueo = timezone.now()
                draft.updated_by = request.user
                draft.save()
                creado = False
            else:
                if not crear_si_no_existe or _datos_vacios(datos):
                    return None, False
                draft = BorradorImportacion.objects.create(
                    cuenta_banco_id=cuenta, periodo=periodo, datos=datos or {},
                    estado=BorradorImportacion.Estado.EN_CURSO,
                    en_curso_por=request.user,
                    inicio_bloqueo=timezone.now(),
                    created_by=request.user, updated_by=request.user)
                creado = True
        return draft, creado

    def list(self, request, *args, **kwargs):
        """Libera los bloqueos vencidos antes de listar.

        Así, tras una pausa (o al cerrar el navegador sin liberar), el borrador
        vuelve a aparecer como disponible para retomarlo.
        """
        limite = timezone.now() - timedelta(minutes=BLOQUEO_MINUTOS)
        BorradorImportacion.objects.filter(
            estado=BorradorImportacion.Estado.EN_CURSO,
        ).filter(
            Q(inicio_bloqueo__isnull=True) | Q(inicio_bloqueo__lt=limite)
        ).update(
            estado=BorradorImportacion.Estado.BORRADOR,
            en_curso_por=None,
            inicio_bloqueo=None,
        )
        return super().list(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        cuenta = (request.data.get('cuenta_banco') or '').strip()
        periodo = (request.data.get('periodo') or '').strip()
        if not cuenta or not periodo:
            return Response({'detail': 'Indique cuenta_banco y periodo.'},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            draft, creado = self._adquirir(
                request, datos=request.data.get('datos') or {})
        except _Bloqueado as e:
            return Response({'detail': str(e), 'bloqueado_por': e.nombre},
                            status=status.HTTP_409_CONFLICT)
        if draft is None:
            return Response(
                {'detail': 'No hay movimientos para guardar en el borrador.'},
                status=status.HTTP_400_BAD_REQUEST)
        return Response(
            self.get_serializer(draft).data,
            status=status.HTTP_201_CREATED if creado else status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='bloquear')
    def bloquear(self, request):
        cuenta = (request.data.get('cuenta_banco') or '').strip()
        periodo = (request.data.get('periodo') or '').strip()
        if not cuenta or not periodo:
            return Response({'detail': 'Indique cuenta_banco y periodo.'},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            draft, _ = self._adquirir(
                request, datos=None, crear_si_no_existe=False)
        except _Bloqueado as e:
            return Response({'detail': str(e), 'bloqueado_por': e.nombre},
                            status=status.HTTP_409_CONFLICT)
        if draft is None:
            return Response(
                {'detail': 'El borrador ya no existe o fue importado.'},
                status=status.HTTP_404_NOT_FOUND)
        return Response(self.get_serializer(draft).data)

    @action(detail=False, methods=['post'], url_path='liberar')
    def liberar(self, request):
        cuenta = (request.data.get('cuenta_banco') or '').strip()
        periodo = (request.data.get('periodo') or '').strip()
        draft = BorradorImportacion.objects.filter(
            cuenta_banco_id=cuenta, periodo=periodo,
            estado__in=[BorradorImportacion.Estado.BORRADOR,
                        BorradorImportacion.Estado.EN_CURSO]).first()
        if not draft:
            return Response({'detail': 'No existe un borrador activo.'},
                            status=status.HTTP_404_NOT_FOUND)
        if draft.en_curso_por_id and draft.en_curso_por_id != request.user.id \
                and not request.user.is_superuser:
            return Response(
                {'detail': 'Solo quien lo tiene en curso o un administrador puede liberarlo.'},
                status=status.HTTP_403_FORBIDDEN)
        draft.estado = BorradorImportacion.Estado.BORRADOR
        draft.en_curso_por = None
        draft.inicio_bloqueo = None
        draft.updated_by = request.user
        draft.save()
        return Response(self.get_serializer(draft).data)

    # ── Exportación a MoviCont ──────────────────────────────────────────────
    @action(detail=False, methods=['post'], url_path='exportar')
    def exportar(self, request):
        cuenta = (request.data.get('cuenta_banco') or '').strip()
        periodo = (request.data.get('periodo') or '').strip()
        registros = request.data.get('registros')
        simular = bool(request.data.get('simular'))
        if not isinstance(registros, list) or not registros:
            return Response({'detail': 'No se recibieron registros.'},
                            status=status.HTTP_400_BAD_REQUEST)

        draft = BorradorImportacion.objects.filter(
            cuenta_banco_id=cuenta, periodo=periodo,
            estado__in=[BorradorImportacion.Estado.BORRADOR,
                        BorradorImportacion.Estado.EN_CURSO]).first()
        if not draft:
            return Response(
                {'detail': 'No existe un borrador activo para esa cuenta y periodo.'},
                status=status.HTTP_404_NOT_FOUND)
        if draft.en_curso_por_id and draft.en_curso_por_id != request.user.id \
                and not _bloqueo_vencido(draft):
            return Response(
                {'detail': f'El extracto ya está en curso por '
                           f'{draft.en_curso_por.NameUser or "otro usuario"}.'},
                status=status.HTTP_409_CONFLICT)

        resultado = None
        try:
            with transaction.atomic():
                # Bloquea el/los comprobantes para serializar la numeración.
                codigos = {str(r.get('cod_comprob') or '').strip()
                           for r in registros}
                list(Comprobante.objects.select_for_update()
                     .filter(codigo__in=codigos))
                registros_num = _numerar(registros)
                resultado = importar_registros(
                    request.user, registros_num, 'solo_nuevos', simular)
                resultado['registros'] = registros_num
                if not simular:
                    if resultado['errores']:
                        raise _ErroresImportacion(resultado)
                    draft.estado = BorradorImportacion.Estado.IMPORTADO
                    draft.en_curso_por = None
                    draft.inicio_bloqueo = None
                    draft.updated_by = request.user
                    draft.datos = {
                        **(draft.datos or {}),
                        'resultado': {
                            k: resultado[k]
                            for k in ('creados', 'actualizados', 'omitidos')
                        },
                    }
                    draft.save()
        except _ErroresImportacion as e:
            return Response(e.resultado, status=status.HTTP_400_BAD_REQUEST)
        return Response(resultado)
