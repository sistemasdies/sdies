import datetime
from itertools import groupby

from django.conf import settings
from django.db.models import Q
from django.http import StreamingHttpResponse, HttpResponse
from django.template.loader import render_to_string
from django.utils.timezone import now

from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework import status
from rest_framework.parsers import MultiPartParser, FormParser

from apps.reports.services import backup
from django.shortcuts import get_object_or_404
from apps.congregacion.models import Congregacion
from apps.membresia.models import Membresia, EquipoTrabajo, EstadoCivil, TipoMatrimonio
from apps.membresia.views.membresia_views import MembresiaViewSet
from apps.organizacion.models.datos_generales import DatosGenerales
from apps.reports.services.balance_sheet import ReportService
from apps.reports.services.auxiliares import auxiliares, CAMPOS_ORDEN
from apps.reports.services.libro_diario import libro_diario
from apps.reports.services.comparativo import comparativo_meses, PeriodoInvalido
from apps.accounting.services.balance_service import BalanceService
from apps.users.services.scopes import scope_para_informes, user_scope
from apps.users.services.role_context import es_superusuario_efectivo


def _multi(p, key):
    vals = []
    for v in p.getlist(key):
        vals.extend(x.strip() for x in v.split(',') if x.strip())
    return vals


def _fecha(request, key):
    texto = (request.query_params.get(key) or '').strip()
    if not texto:
        return None
    try:
        return datetime.datetime.strptime(texto, '%Y-%m-%d').date()
    except ValueError:
        return None


class BalanceGeneralView(APIView):
    module             = 'reportes'
    permission_classes = [IsAuthenticated]
    def get(self, request):
        fecha_hasta = request.query_params.get('fecha_hasta', str(datetime.date.today()))
        scope = scope_para_informes(request.user)
        return Response(ReportService.balance_general(
            fecha_hasta, solo_centros=scope['centros_costo']))


class EstadoResultadosView(APIView):
    module             = 'reportes'
    permission_classes = [IsAuthenticated]
    def get(self, request):
        today       = datetime.date.today()
        fecha_desde = request.query_params.get('fecha_desde', f"{today.year}-01-01")
        fecha_hasta = request.query_params.get('fecha_hasta', str(today))
        excluir_cierre = request.query_params.get('excluir_cierre', '').lower() in ('1', 'true', 'si', 'yes')
        scope = scope_para_informes(request.user)
        # Filtro opcional por centros de costo seleccionados en el frontend.
        centros_sel = request.query_params.get('centro', '')
        solo_centros = scope['centros_costo']
        if centros_sel:
            seleccionados = set(c for c in centros_sel.split(',') if c)
            if solo_centros is not None:
                solo_centros = solo_centros & seleccionados
            else:
                solo_centros = seleccionados
        return Response(ReportService.estado_resultados(
            fecha_desde, fecha_hasta, excluir_cierre=excluir_cierre,
            solo_centros=solo_centros))


class BalanceComprobacionView(APIView):
    module             = 'reportes'
    permission_classes = [IsAuthenticated]
    def get(self, request):
        today       = datetime.date.today()
        fecha_desde = request.query_params.get('fecha_desde', f"{today.year}-01-01")
        fecha_hasta = request.query_params.get('fecha_hasta', str(today))
        scope = scope_para_informes(request.user)
        return Response(BalanceService.balance_comprobacion(
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            libros=_multi(request.query_params, 'libro'),
            cuentas=_multi(request.query_params, 'cuenta'),
            centros=_multi(request.query_params, 'centro'),
            nivel=request.query_params.get('nivel', 4),
            solo_centros=scope['centros_costo'],
        ))


class AuxiliaresView(APIView):
    module             = 'auxiliares'
    permission_classes = [IsAuthenticated]

    def get(self, request):
        p = request.query_params
        fecha_desde = _fecha(request, 'fecha_desde')
        fecha_hasta = _fecha(request, 'fecha_hasta')
        if not fecha_hasta:
            fecha_hasta = datetime.date.today()

        orden1 = (p.get('orden1') or 'fecha').lower()
        orden2 = (p.get('orden2') or 'cuenta').lower()
        orden3 = (p.get('orden3') or 'cedula').lower()
        dir1 = (p.get('dir1') or 'asc').lower()
        dir2 = (p.get('dir2') or 'asc').lower()
        dir3 = (p.get('dir3') or 'asc').lower()

        scope = scope_para_informes(request.user)

        data = auxiliares(
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            cuentas=_multi(p, 'cuenta'),
            centros=_multi(p, 'centro_costo'),
            comprobantes=_multi(p, 'comprobante'),
            cedulas=_multi(p, 'cedula'),
            orden1=orden1 if orden1 in CAMPOS_ORDEN else 'fecha',
            orden2=orden2 if orden2 in CAMPOS_ORDEN else 'cuenta',
            orden3=orden3 if orden3 in CAMPOS_ORDEN else 'cedula',
            dir1=dir1 if dir1 in {'asc', 'desc'} else 'asc',
            dir2=dir2 if dir2 in {'asc', 'desc'} else 'asc',
            dir3=dir3 if dir3 in {'asc', 'desc'} else 'asc',
            saldos_iniciales=(p.get('saldos_iniciales', 'no') == 'si'),
            subtotales_cedula=(p.get('subtotales_cedula', 'no') == 'si'),
            solo_centros=scope['centros_costo'],
            observacion=(p.get('observacion') or '').strip() or None,
        )
        return Response(data)


class LibroDiarioView(APIView):
    module             = 'reportes'
    permission_classes = [IsAuthenticated]

    def get(self, request):
        p = request.query_params
        fecha_desde = _fecha(request, 'fecha_desde')
        fecha_hasta = _fecha(request, 'fecha_hasta')
        scope = scope_para_informes(request.user)
        orden = (p.get('orden') or 'fecha').lower()
        dir_orden = (p.get('dir') or 'asc').lower()
        return Response(libro_diario(
            fecha_desde=fecha_desde,
            fecha_hasta=fecha_hasta,
            comprobantes=_multi(p, 'comprobante'),
            centros=_multi(p, 'centro_costo'),
            con_saldo_anterior=(p.get('con_saldo_anterior', 'no').lower()
                                in {'si', 'true', '1', 'on'}),
            orden=orden if orden in {'fecha', 'cod_comprob', 'num_comprob',
                                     'item_comprob', 'cuenta', 'centro_costo',
                                     'doc_ref', 'tercero', 'descripcion',
                                     'debito', 'credito'} else 'fecha',
            dir_orden=dir_orden if dir_orden in {'asc', 'desc'} else 'asc',
            scope=scope,
        ))


class ComparativoMesesView(APIView):
    module             = 'saldos_meses'
    permission_classes = [IsAuthenticated]

    def get(self, request):
        p = request.query_params
        scope = scope_para_informes(request.user)
        agrupacion = 'anio' if (p.get('agrupacion') or 'mes').lower() == 'anio' else 'mes'
        hoy = datetime.date.today()
        inicio = p.get('inicio') or None
        if not inicio:
            inicio = f'{hoy.year:04d}' if agrupacion == 'anio' else f'{hoy.year:04d}-{hoy.month:02d}'
        try:
            cantidad = int(p.get('cantidad') or 12)
        except (TypeError, ValueError):
            cantidad = 12
        cantidad = max(1, min(12, cantidad))
        try:
            data = comparativo_meses(
                inicio=inicio,
                cuentas=_multi(p, 'cuenta'),
                centros=_multi(p, 'centro_costo'),
                comprobantes=_multi(p, 'comprobante'),
                cedulas=_multi(p, 'cedula'),
                detalle_terceros=(p.get('detalle_terceros', 'no') == 'si'),
                solo_centros=scope['centros_costo'],
                agrupacion=agrupacion,
                cantidad=cantidad,
            )
        except PeriodoInvalido as e:
            return Response({'detail': str(e)}, status=400)
        return Response(data)


class ExportarReporteView(APIView):
    module             = 'reportes'
    permission_classes = [IsAuthenticated]
    def post(self, request):
        tipo    = request.data.get('tipo')
        formato = request.data.get('formato', 'pdf')
        desde   = request.data.get('fecha_desde')
        hasta   = request.data.get('fecha_hasta', str(datetime.date.today()))
        email   = request.data.get('email', request.user.email)
        if not tipo:
            return Response({'error': 'El campo tipo es requerido.'}, status=400)
        from apps.reports.tasks import generar_reporte_pdf, generar_reporte_excel
        from celery.exceptions import CeleryError
        task   = generar_reporte_pdf if formato == 'pdf' else generar_reporte_excel
        try:
            result = task.delay(tipo, desde, hasta, email)
            return Response({'task_id': result.id, 'estado': 'encolado', 'email': email})
        except (CeleryError, OSError):
            task.run(tipo, desde, hasta, email)
            return Response({'estado': 'ok', 'email': email})


class IsSuperUser(BasePermission):
    message = 'Solo el superusuario puede gestionar copias de seguridad.'

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated
                    and es_superusuario_efectivo(request.user))


class BackupExportView(APIView):
    permission_classes = [IsSuperUser]

    def get(self, request):
        incluir_media = request.query_params.get('incluir_media', 'false').lower() == 'true'
        timestamp = now().strftime('%Y%m%d_%H%M%S')

        try:
            ruta_sql = backup.crear_dump_temporal()
        except backup.BackupError as e:
            return Response({'detail': str(e)},
                            status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        if incluir_media:
            nombre_sql = f'sdies_backup_{timestamp}.sql'
            try:
                ruta = backup.crear_zip_temporal(
                    ruta_sql, nombre_sql, getattr(settings, 'MEDIA_ROOT', None),
                )
            except Exception as e:
                return Response({'detail': f'No se pudo crear el archivo .zip: {e}'},
                                status=status.HTTP_500_INTERNAL_SERVER_ERROR)
            response = StreamingHttpResponse(backup.leer_y_borrar(ruta),
                                             content_type='application/zip')
            response['Content-Disposition'] = (
                f'attachment; filename="sdies_backup_completo_{timestamp}.zip"'
            )
        else:
            response = StreamingHttpResponse(backup.gzip_y_borrar(ruta_sql),
                                             content_type='application/gzip')
            response['Content-Disposition'] = (
                f'attachment; filename="sdies_backup_{timestamp}.sql.gz"'
            )

        response['Cache-Control'] = 'no-store'
        return response


class BackupImportView(APIView):
    permission_classes = [IsSuperUser]
    parser_classes = (MultiPartParser, FormParser)

    def post(self, request):
        if 'archivo' not in request.FILES:
            return Response(
                {'detail': 'Archivo requerido: archivo (.sql, .sql.gz o .zip)'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        archivo = request.FILES['archivo']
        nombre = (archivo.name or '').lower()

        if not nombre.endswith(('.sql', '.sql.gz', '.zip')):
            return Response(
                {'detail': 'Formato inválido. Usa .sql, .sql.gz o .zip'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            salida = backup.restaurar_desde_archivo(archivo)
        except backup.BackupError as e:
            return Response({'detail': str(e)},
                            status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({
            'detail': 'Restauración completada con éxito.',
            'salida': salida[:2000],
        })


def _contexto_ficha_membresia(membresia, org=None, fecha_hoy=None):
    """Arma el contexto compartido por la ficha individual y el reporte en lote."""
    tercero = membresia.tercero
    org = org if org is not None else DatosGenerales.get_solo()
    return {
        'fecha_hoy': fecha_hoy or datetime.date.today(),
        'org_nombre': org.NombreOrganizacion,
        'org_logo': org.LogoDeLaOrganizacion,
        'nombre_completo': membresia.nombre_completo,
        'membresia_id': str(membresia.id),
        'foto': membresia.foto or '',
        'cedula': tercero.cedula,
        'fecha_nacimiento': tercero.fecha_nacimiento,
        'lugar_nacimiento': tercero.lugar_nacimiento,
        'sexo': tercero.sexo,
        'sexo_label': ('Masculino' if tercero.sexo == 'M' else
                       ('Femenino' if tercero.sexo == 'F' else tercero.sexo)),
        'tipo_sangre': membresia.tipo_sangre or '',
        'estado_civil': membresia.estado_civil,
        'estado_civil_label': dict(EstadoCivil.choices).get(
            membresia.estado_civil, membresia.estado_civil),
        'tipo_matrimonio': membresia.tipo_matrimonio,
        'tipo_matrimonio_label': dict(TipoMatrimonio.choices).get(
            membresia.tipo_matrimonio, membresia.tipo_matrimonio),
        'nombre_conyuge': membresia.nombre_conyuge,
        'fecha_matrimonio': membresia.fecha_matrimonio,
        'lugar_matrimonio': membresia.lugar_matrimonio,
        'nombre_oficiado_por': membresia.nombre_oficiado_por,
        'nombre_papa': membresia.nombre_papa,
        'nombre_mama': membresia.nombre_mama,
        'personas_a_cargo': membresia.personas_a_cargo,
        'estado': membresia.estado_id if membresia.estado_id else '',
        'estado_label': membresia.estado.descripcion if membresia.estado else '',
        'activo': membresia.activo,
        'direccion': tercero.direccion,
        'barrio': tercero.barrio,
        'codigo_postal': tercero.codigo_postal,
        'distrito': tercero.distrito,
        'telefono1': tercero.telefono1,
        'celular': tercero.celular,
        'email': tercero.email,
        'escolaridad': membresia.escolaridad,
        'profesion': membresia.profesion,
        'ocupacion': membresia.ocupacion,
        'lugar_de_trabajo': membresia.lugar_de_trabajo,
        'telefono_trabajo': membresia.telefono_trabajo,
        'comentarios_academico_laboral': membresia.comentarios_academico_laboral,
        'congregacion': membresia.congregacion,
        'congregacion_nombre': (membresia.congregacion.nombre
                                if membresia.congregacion else ''),
        'sw_bautizado': membresia.sw_bautizado,
        'serial_bautismo': membresia.serial_bautismo,
        'fecha_bautismo': membresia.fecha_bautismo,
        'lugar_bautismo': membresia.lugar_bautismo,
        'pastor_que_bautizo': membresia.pastor_que_bautizo,
        'sw_promesado': membresia.sw_promesado,
        'serial_membresia': membresia.serial_membresia,
        'fecha_promesado': membresia.fecha_promesado,
        'lugar_promesado': membresia.lugar_promesado,
        'congregacion_anterior': membresia.congregacion_anterior,
        'salio_para': membresia.salio_para,
        'fecha_llegada': membresia.fecha_llegada,
        'fecha_salida': membresia.fecha_salida,
        'comentarios_eclesiales': membresia.comentarios_eclesiales,
        'politica_datos_chk1': membresia.politica_datos_chk1,
        'politica_datos_chk2': membresia.politica_datos_chk2,
        'politica_datos_chk3': membresia.politica_datos_chk3,
        'politica_datos_chk4': membresia.politica_datos_chk4,
        'comentario_familiar': membresia.comentario_familiar,
        'comentarios': tercero.comentarios,
        'folio_reg_civil': membresia.folio_reg_civil,
        'fecha_fallecido': membresia.fecha_fallecido,
        'oficina_reg_civil': membresia.oficina_reg_civil,
        'lugar_fallecimiento': membresia.lugar_fallecimiento,
    }


def _html_response(template, context):
    html = render_to_string(template, context)
    return HttpResponse(html, content_type='text/html; charset=utf-8')


class FichaMembresiaView(APIView):
    module = 'reportes'
    permission_classes = [IsAuthenticated]

    def get(self, request):
        mid = request.query_params.get('id')
        if not mid:
            return Response({'detail': 'Debe indicar id de la membresia.'},
                            status=status.HTTP_400_BAD_REQUEST)
        membresia = get_object_or_404(Membresia, pk=mid)
        return _html_response(
            'reports/ficha_membresia.html', _contexto_ficha_membresia(membresia))


class FichasMembresiaView(MembresiaViewSet):
    """Fichas imprimibles con exactamente los filtros del listado de membresías."""
    module = 'reportes'
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def list(self, request, *args, **kwargs):
        membresias = self.filter_queryset(self.get_queryset())
        org = DatosGenerales.get_solo()
        fecha_hoy = datetime.date.today()
        fichas_html = [
            render_to_string(
                'reports/ficha_membresia_contenido.html',
                _contexto_ficha_membresia(m, org=org, fecha_hoy=fecha_hoy),
            )
            for m in membresias
        ]
        return _html_response('reports/fichas_membresia.html', {
            'fichas_html': fichas_html,
        })


class EquiposTrabajoReporteView(APIView):
    module = 'reportes'
    permission_classes = [IsAuthenticated]
    anio_minimo = 1900
    anio_maximo = 2100

    def get(self, request):
        codigos = list(dict.fromkeys(_multi(request.query_params, 'congregacion')))
        if not codigos:
            return Response(
                {'detail': 'Debe indicar al menos un código de congregacion.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        texto_anio = (request.query_params.get('anio') or '').strip()
        if not texto_anio:
            return Response({'detail': 'Debe indicar el parámetro anio.'},
                            status=status.HTTP_400_BAD_REQUEST)
        if (len(texto_anio) != 4 or not texto_anio.isascii()
                or not texto_anio.isdigit()):
            return self._error_anio()
        anio = int(texto_anio)
        if not self.anio_minimo <= anio <= self.anio_maximo:
            return self._error_anio()

        scope = user_scope(request.user)
        permitidas = scope['congregaciones']
        if permitidas is not None and any(c not in permitidas for c in codigos):
            return Response(
                {'detail': 'No tiene acceso a una o más congregaciones seleccionadas.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        congregaciones = list(
            Congregacion.objects.filter(codigo__in=codigos).order_by('codigo', 'nombre'))
        encontradas = {c.codigo for c in congregaciones}
        faltantes = sorted(set(codigos) - encontradas)
        if faltantes:
            return Response(
                {'detail': f"No existen las congregaciones: {', '.join(faltantes)}."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        inicio = datetime.date(anio, 1, 1)
        fin = datetime.date(anio, 12, 31)
        equipos = (
            EquipoTrabajo.objects.filter(
                deleted=False,
                congregacion__in=congregaciones,
            )
            # Los registros anteriores a las vigencias pueden no tener fecha inicial.
            .filter(Q(vigencia_desde__isnull=True) | Q(vigencia_desde__lte=fin))
            .filter(Q(vigencia_hasta__isnull=True) | Q(vigencia_hasta__gte=inicio))
            .select_related(
                'area_trabajo', 'cargo', 'congregacion',
                'responsable', 'responsable__tercero',
            )
            .order_by(
                'congregacion__codigo',
                'area_trabajo__codigo_area',
                'cargo__codigo_cargo',
                'responsable__tercero__apellido1',
                'responsable__tercero__apellido2',
                'responsable__tercero__nombre1',
                'responsable__tercero__nombre2',
                'responsable_id',
                'id',
            )
        )

        por_congregacion = {c.codigo: [] for c in congregaciones}
        for equipo in equipos:
            por_congregacion[equipo.congregacion_id].append(equipo)

        secciones = []
        for congregacion in congregaciones:
            areas = [
                {'area': area, 'equipos': list(integrantes)}
                for area, integrantes in groupby(
                    por_congregacion[congregacion.codigo],
                    key=lambda equipo: equipo.area_trabajo,
                )
            ]
            secciones.append({'congregacion': congregacion, 'areas': areas})

        return _html_response('reports/equipos_trabajo.html', {
            'titulo': f'Directivas de trabajo del Año {anio}',
            'periodo': f'({inicio.isoformat()} — {fin.isoformat()})',
            'secciones': secciones,
        })

    def _error_anio(self):
        return Response(
            {'detail': (f'El parámetro anio debe tener formato YYYY y estar entre '
                        f'{self.anio_minimo} y {self.anio_maximo}.')},
            status=status.HTTP_400_BAD_REQUEST,
        )
