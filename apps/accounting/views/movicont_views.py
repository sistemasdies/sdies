from datetime import datetime, date
from decimal import Decimal, InvalidOperation

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.db import transaction
from django.db.models import Sum, Count, CharField, OuterRef, Subquery, Exists, Q, Value, BooleanField
from django.core.exceptions import ValidationError as DjangoValidationError
from apps.accounting.models import (
    MoviCont, Comprobante, Cuenta, Tercero, CentroCosto
)
from apps.accounting.serializers.movicont import (
    MoviContSerializer, MoviContCreateSerializer, MoviContAsientoSerializer,
    MoviContUpdateSerializer, MoviContAddLineSerializer,
)
from apps.users.services.scopes import (
    user_scope, validar_fecha_cierre, linea_permitida,
)
from apps.accounting.services.cierre_periodo import (
    CierrePeriodoError, asignar_numero, generar_propuesta, siguiente_numero,
)
from apps.core.utils.pagination import StandardPagination
from apps.audit.models import AuditLog


COLUMNAS_IMPORT = [
    'cod_comprob', 'num_comprob', 'item_comprob', 'cuenta', 'doc_ref',
    'observacion', 'cedula', 'centro_costo', 'doc_soporte',
    'vr_debitos', 'vr_creditos', 'fecha',
]


def _parsear_fecha(valor):
    texto = str(valor or '').strip()
    for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%Y/%m/%d', '%d-%m-%Y'):
        try:
            return datetime.strptime(texto, fmt).date()
        except ValueError:
            continue
    return None


def _multi(p, key):
    """Extrae una lista de valores de un query param (repetido o separado por coma)."""
    vals = []
    for v in p.getlist(key):
        vals.extend(x.strip() for x in v.split(',') if x.strip())
    return vals


def _numero(p, key):
    """Parsea un número de query param (o None si inválido)."""
    valor = p.get(key)
    if not valor:
        return None
    try:
        return Decimal(str(valor).replace(',', '.'))
    except (InvalidOperation, TypeError, ValueError):
        return None


def importar_registros(user, registros, modo, simular=False):
    """Importa líneas de MoviCont y devuelve el resumen.

    Reutilizable por la importación de extractos bancarios, que asigna el
    número de comprobante en el momento de exportar.
    """
    comprobantes = {c.codigo: c for c in Comprobante.objects.filter(deleted=False)}
    cuentas      = {c.codigo: c for c in Cuenta.objects.filter(deleted=False)}
    terceros     = {t.cedula: t for t in Tercero.objects.filter(deleted=False)}
    centros      = {c.codigo: c for c in CentroCosto.objects.filter(deleted=False)}

    scope = user_scope(user)

    # Existentes incluyendo soft-deleted (para respetar la clave única)
    claves  = set()
    for r in registros:
        try:
            claves.add((str(r.get('cod_comprob', '')).strip(),
                        int(r.get('num_comprob')), int(r.get('item_comprob'))))
        except (TypeError, ValueError):
            continue
    existentes = {}
    if claves:
        for m in MoviCont.all_objects.all():
            k = (str(m.cod_comprob_id), m.num_comprob, m.item_comprob)
            if k in claves:
                existentes[k] = m

    creados = actualizados = omitidos = 0
    errores = []

    def ref(dato, cod=None, num=None):
        return f"{cod if cod is not None else dato.get('cod_comprob', '')}-{num if num is not None else dato.get('num_comprob', '')}"

    for i, dato in enumerate(registros, start=1):
        errs = []
        try:
            num  = int(dato.get('num_comprob'))  if str(dato.get('num_comprob') or '').strip() else 0
            item = int(dato.get('item_comprob')) if str(dato.get('item_comprob') or '').strip() else 0
        except (TypeError, ValueError):
            errs.append('num_comprob e item_comprob deben ser números')
        cod = str(dato.get('cod_comprob', '')).strip()
        if not cod:
            errs.append('Falta cod_comprob')

        if errs:
            errores.append({'fila': i, 'referencia': ref(dato), 'error': ' | '.join(errs)})
            continue

        comprobante = comprobantes.get(cod)
        if not comprobante:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Comprobante '{cod}' no existe"})
            continue
        if scope['comprobantes'] is not None and cod not in scope['comprobantes']:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Comprobante '{cod}' no está permitido para su rol"})
            continue
        if not comprobante.activo:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Comprobante '{cod}' está inactivo"})
            continue

        cuenta_cod = str(dato.get('cuenta', '')).strip()
        cuenta = cuentas.get(cuenta_cod)
        if not cuenta:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Cuenta '{cuenta_cod}' no existe"})
            continue
        if scope['cuentas'] is not None and cuenta_cod not in scope['cuentas']:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Cuenta '{cuenta_cod}' no está permitida para su rol"})
            continue
        if not (cuenta.es_detalle and cuenta.is_active):
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Cuenta '{cuenta_cod}' no es de detalle o está inactiva"})
            continue

        fecha = _parsear_fecha(dato.get('fecha'))
        if dato.get('fecha') and not fecha:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Fecha inválida: {dato.get('fecha')}"})
            continue

        cedula = str(dato.get('cedula', '') or '').strip()
        tercero = terceros.get(cedula) if cedula else None
        if cedula and not tercero:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Tercero '{cedula}' no existe"})
            continue

        cc_cod = str(dato.get('centro_costo', '') or '').strip()
        cc_obj = centros.get(cc_cod) if cc_cod else None
        if cc_cod and not cc_obj:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Centro de costo '{cc_cod}' no existe"})
            continue
        if scope['centros_costo'] is not None and (not cc_obj or cc_cod not in scope['centros_costo']):
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': f"Centro de costo '{cc_cod or '(vacío)'}' no está permitido para su rol"})
            continue

        try:
            deb = Decimal(str(dato.get('vr_debitos', 0) or 0))
            cre = Decimal(str(dato.get('vr_creditos', 0) or 0))
        except (InvalidOperation, TypeError, ValueError):
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': 'vr_debitos y vr_creditos deben ser numéricos'})
            continue

        doc_ref     = str(dato.get('doc_ref', '') or '').strip()
        observacion = str(dato.get('observacion', '') or '').strip()
        doc_soporte = str(dato.get('doc_soporte', '') or '').strip()
        if len(doc_ref) > 14 or len(doc_soporte) > 15 or len(observacion) > 200:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': 'doc_ref (14), doc_soporte (15) u observación (200) exceden el máximo'})
            continue

        clave      = (cod, num, item)
        existente  = existentes.get(clave)
        if existente and modo == 'solo_nuevos':
            omitidos += 1
            continue
        if not existente and modo == 'reemplazar':
            omitidos += 1
            continue

        if existente:
            err_cierre = validar_fecha_cierre(
                user, existente.fecha, accion='modificar movimientos')
        else:
            err_cierre = validar_fecha_cierre(
                user, fecha, accion='adicionar movimientos')
        if err_cierre:
            errores.append({'fila': i, 'referencia': ref(dato, cod, num),
                            'error': err_cierre})
            continue

        if existente:
            # En actualización solo se sobrescriben campos provistos (no vacíos)
            if not doc_ref:     doc_ref     = existente.doc_ref
            if not observacion: observacion = existente.observacion
            if not doc_soporte: doc_soporte = existente.doc_soporte
            if fecha is None:   fecha       = existente.fecha
        else:
            # Registro nuevo: los campos faltantes se autocompletan
            if not doc_ref:     doc_ref     = '.'
            if not observacion: observacion = '.'
            if not doc_soporte: doc_soporte = '.'
            if fecha is None:   fecha       = date(1900, 1, 1)

        kwargs = dict(
            cod_comprob=comprobante, num_comprob=num, item_comprob=item,
            fecha=fecha, cuenta=cuenta, doc_ref=doc_ref,
            observacion=observacion, cedula=tercero, centro_costo=cc_obj,
            doc_soporte=doc_soporte, vr_debitos=deb, vr_creditos=cre,
        )
        if existente:
            for k, v in kwargs.items():
                setattr(existente, k, v)
            existente.deleted = False
            existente.deleted_at = None
            existente.deleted_by = None
            existente.updated_by = user
            if not simular:
                existente.save()
            actualizados += 1
        else:
            if not simular:
                MoviCont.objects.create(created_by=user, **kwargs)
            creados += 1

    return {
        'creados':     creados,
        'actualizados': actualizados,
        'omitidos':    omitidos,
        'errores':     errores,
        'simulado':    simular,
    }


class MoviContViewSet(viewsets.GenericViewSet):
    module             = 'asientos'
    permission_classes = [IsAuthenticated]
    pagination_class   = StandardPagination

    def get_queryset(self):
        """Base de lectura: sin filtro de rol por renglón.

        El alcance se aplica a nivel de movimiento en `_aplicar_lectura`, para
        que un asiento visible se muestre completo (y cuadrado) aunque algún
        renglón tenga un dato no permitido al usuario.
        """
        return MoviCont.objects.filter(deleted=False)

    @staticmethod
    def _filtrar_scope(qs, scope):
        if scope['comprobantes'] is not None:
            qs = qs.filter(cod_comprob__codigo__in=scope['comprobantes'])
        if scope['cuentas'] is not None:
            qs = qs.filter(cuenta__codigo__in=scope['cuentas'])
        if scope['centros_costo'] is not None:
            qs = qs.filter(centro_costo__codigo__in=scope['centros_costo'])
        return qs

    @staticmethod
    def _condicion_scope(scope):
        cond = Q()
        if scope['comprobantes'] is not None:
            cond &= Q(cod_comprob__codigo__in=scope['comprobantes'])
        if scope['cuentas'] is not None:
            cond &= Q(cuenta__codigo__in=scope['cuentas'])
        if scope['centros_costo'] is not None:
            cond &= Q(centro_costo__codigo__in=scope['centros_costo'])
        return cond

    def get_queryset_editable(self):
        """Renglones que el usuario puede modificar (alcance estricto)."""
        return self._filtrar_scope(self.get_queryset(), user_scope(self.request.user))

    def _aplicar_lectura(self, qs, scope):
        """Incluye solo movimientos con al menos un renglón permitido.

        Una vez visible el movimiento, se conservan TODOS sus renglones de `qs`
        (que ya trae los filtros del request), sin recortar por rol.
        """
        if not any(scope[k] is not None
                   for k in ('comprobantes', 'cuentas', 'centros_costo')):
            return qs
        # La visibilidad se decide sobre el movimiento completo, no sobre los
        # filtros del request (si no, filtrar por un CC bloqueado ocultaría el
        # asiento aunque tenga otra línea permitida).
        permitidas = self._filtrar_scope(self.get_queryset(), scope).filter(
            cod_comprob=OuterRef('cod_comprob'),
            num_comprob=OuterRef('num_comprob'),
        )
        return qs.filter(Exists(permitidas))

    def _annotar_editable(self, qs, scope):
        """Marca cada movimiento como editable o con renglones bloqueados."""
        if not any(scope[k] is not None
                   for k in ('comprobantes', 'cuentas', 'centros_costo')):
            return qs.annotate(editable=Value(True, output_field=BooleanField()))
        cond = self._condicion_scope(scope)
        bloqueadas = self.get_queryset().filter(
            cod_comprob=OuterRef('cod_comprob'),
            num_comprob=OuterRef('num_comprob'),
        ).exclude(cond)
        return qs.annotate(editable=~Exists(bloqueadas))

    def _respuesta_bloqueado(self, request, cod, num, item=None):
        """403 cuando el movimiento existe pero está fuera del alcance de escritura."""
        qs = self.get_queryset().filter(cod_comprob__codigo=cod, num_comprob=num)
        if item is not None:
            qs = qs.filter(item_comprob=item)
        fila = qs.first()
        if not fila:
            return Response({'detail': 'Movimiento no encontrado.'},
                            status=status.HTTP_404_NOT_FOUND)
        scope = user_scope(request.user)
        motivos = []
        if scope['comprobantes'] is not None and fila.cod_comprob_id not in scope['comprobantes']:
            motivos.append('comprobante')
        if scope['cuentas'] is not None and fila.cuenta_id not in scope['cuentas']:
            motivos.append('cuenta')
        if scope['centros_costo'] is not None and fila.centro_costo_id not in scope['centros_costo']:
            motivos.append('centro de costo')
        return Response({
            'detail': 'No puede modificar este movimiento: '
                      f"{' / '.join(motivos) or 'dato'} no permitido para su rol.",
            'editable': False,
        }, status=status.HTTP_403_FORBIDDEN)

    def list(self, request):
        qs = self.get_queryset()
        p  = request.query_params
        if p.get('fecha_desde'):  qs = qs.filter(fecha__gte=p['fecha_desde'])
        if p.get('fecha_hasta'):  qs = qs.filter(fecha__lte=p['fecha_hasta'])

        comprobantes = _multi(p, 'comprobante')
        if comprobantes: qs = qs.filter(cod_comprob__codigo__in=comprobantes)
        cuentas = _multi(p, 'cuenta')
        if cuentas: qs = qs.filter(cuenta__codigo__in=cuentas)
        centros = _multi(p, 'centro_costo')
        if centros: qs = qs.filter(centro_costo__codigo__in=centros)
        cedulas = _multi(p, 'cedula')
        if cedulas: qs = qs.filter(cedula__in=cedulas)

        # Rango de Nº de comprobante (común a todas las líneas del movimiento)
        num_min = _numero(p, 'num_comprob_min')
        num_max = _numero(p, 'num_comprob_max')
        if num_min is not None: qs = qs.filter(num_comprob__gte=num_min)
        if num_max is not None: qs = qs.filter(num_comprob__lte=num_max)

        # Rangos de débito/crédito sobre el TOTAL del movimiento (no por renglón),
        # aplicados después de agrupar para coincidir con las columnas mostradas.
        deb_min = _numero(p, 'vr_debitos_min')
        deb_max = _numero(p, 'vr_debitos_max')
        cre_min = _numero(p, 'vr_creditos_min')
        cre_max = _numero(p, 'vr_creditos_max')

        doc_ref = p.get('doc_ref')
        if doc_ref: qs = qs.filter(doc_ref__icontains=doc_ref)

        doc_soporte = p.get('doc_soporte')
        if doc_soporte: qs = qs.filter(doc_soporte__icontains=doc_soporte)

        observacion = p.get('observacion')
        if observacion: qs = qs.filter(observacion__icontains=observacion)

        scope = user_scope(request.user)
        qs = self._aplicar_lectura(qs, scope)

        orden = p.get('orden')
        campos_orden = {'cod_comprob', 'num_comprob', 'fecha',
                        'num_lineas', 'total_debitos', 'total_creditos'}
        campo_orden = None
        if orden:
            base = orden[1:] if orden.startswith('-') else orden
            if base in campos_orden:
                campo_orden = orden

        def _ordenar(queryset):
            return queryset.order_by(campo_orden, '-fecha', '-num_comprob', '-cod_comprob') \
                if campo_orden else queryset.order_by('-fecha', '-num_comprob', '-cod_comprob')

        # Paso 1: agrupación ligera para paginar (SUM/COUNT + HAVING sobre totales),
        # sin subconsultas correlacionadas ni anotación de editable.
        claves = _ordenar(
            qs.values('cod_comprob', 'num_comprob', 'fecha')
              .annotate(
                  total_debitos=Sum('vr_debitos'),
                  total_creditos=Sum('vr_creditos'),
                  num_lineas=Count('id'),
              )
        )
        if deb_min is not None: claves = claves.filter(total_debitos__gte=deb_min)
        if deb_max is not None: claves = claves.filter(total_debitos__lte=deb_max)
        if cre_min is not None: claves = claves.filter(total_creditos__gte=cre_min)
        if cre_max is not None: claves = claves.filter(total_creditos__lte=cre_max)

        page = self.paginate_queryset(claves)
        filas_pagina = list(page or [])

        # Paso 2: las subconsultas, totales y editable se calculan ÚNICAMENTE
        # sobre las líneas de los movimientos de esta página (≤ page_size).
        cond_pagina = Q()
        for fila in filas_pagina:
            cond_pagina |= Q(
                cod_comprob=fila['cod_comprob'],
                num_comprob=fila['num_comprob'],
                fecha=fila['fecha'],
            )
        page_qs = qs.filter(cond_pagina) if filas_pagina else qs.none()

        # Primeras dos líneas del movimiento (por item_comprob) para la lista
        lineas_mov = page_qs.filter(
            cod_comprob=OuterRef('cod_comprob'),
            num_comprob=OuterRef('num_comprob'),
        ).order_by('item_comprob')

        grouped = _ordenar(
            page_qs.values('cod_comprob', 'num_comprob', 'fecha')
              .annotate(
                  total_debitos=Sum('vr_debitos'),
                  total_creditos=Sum('vr_creditos'),
                  num_lineas=Count('id'),
                  cuenta1=Subquery(
                      lineas_mov.values('cuenta__codigo')[:1],
                      output_field=CharField(),
                  ),
                  cuenta1_desc=Subquery(
                      lineas_mov.values('cuenta__descripcion')[:1],
                      output_field=CharField(),
                  ),
                  cuenta2=Subquery(
                      lineas_mov.values('cuenta__codigo')[1:2],
                      output_field=CharField(),
                  ),
                  cuenta2_desc=Subquery(
                      lineas_mov.values('cuenta__descripcion')[1:2],
                      output_field=CharField(),
                  ),
                  observacion1=Subquery(
                      lineas_mov.values('observacion')[:1],
                      output_field=CharField(),
                  ),
              )
        )
        grouped = self._annotar_editable(grouped, scope)
        return self.get_paginated_response(MoviContAsientoSerializer(grouped, many=True).data)

    def create(self, request):
        serializer = MoviContCreateSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        filas = serializer.save()
        try:
            AuditLog.objects.create(
                user=request.user if request.user.is_authenticated else None,
                action='create',
                resource='MoviCont',
                resource_id=f'{filas[0].cod_comprob_id}-{filas[0].num_comprob}' if filas else '',
                after_data={'filas': len(filas)},
                ip_address=request.META.get('HTTP_X_FORWARDED_FOR', request.META.get('REMOTE_ADDR')),
                user_agent=request.META.get('HTTP_USER_AGENT', '')[:500],
                endpoint=request.path,
                http_method=request.method,
            )
        except Exception:
            pass
        return Response(MoviContSerializer(filas, many=True).data,
                        status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='detalle')
    def detalle(self, request):
        cod_comprob = request.query_params.get('cod_comprob')
        num_comprob = request.query_params.get('num_comprob')
        if not cod_comprob or num_comprob is None:
            return Response({'detail': 'Faltan cod_comprob y num_comprob.'},
                            status=status.HTTP_400_BAD_REQUEST)
        filas_qs = self.get_queryset().filter(
            cod_comprob__codigo=cod_comprob, num_comprob=num_comprob
        )
        scope = user_scope(request.user)
        filas_qs = self._aplicar_lectura(filas_qs, scope)
        filas = list(filas_qs.order_by('item_comprob'))
        for f in filas:
            f.editable = linea_permitida(
                scope, f.cod_comprob_id, f.cuenta_id, f.centro_costo_id)
        return Response(MoviContSerializer(filas, many=True).data)

    @action(detail=False, methods=['post'], url_path='editar-linea')
    def editar_linea(self, request):
        """Edita una línea: cualquier campo excepto CodComprob/NumComprob/ItemComprob.
        Si se envía 'fecha', se aplica a todas las líneas del movimiento."""
        serializer = MoviContUpdateSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        filas = list(self.get_queryset_editable().filter(
            cod_comprob__codigo=v['cod_comprob'], num_comprob=v['num_comprob']))
        if not filas:
            return self._respuesta_bloqueado(
                request, v['cod_comprob'], v['num_comprob'], v['item_comprob'])
        fila = next((f for f in filas if f.item_comprob == v['item_comprob']), None)
        if not fila:
            return self._respuesta_bloqueado(
                request, v['cod_comprob'], v['num_comprob'], v['item_comprob'])

        error_mov = validar_fecha_cierre(request.user, filas[0].fecha,
                                         accion='modificar movimientos')
        if error_mov:
            return Response({'detail': error_mov}, status=status.HTTP_400_BAD_REQUEST)
        if 'fecha' in v:
            error_fecha = validar_fecha_cierre(request.user, v['fecha'],
                                               accion='cambiar la fecha a un movimiento')
            if error_fecha:
                return Response({'detail': error_fecha}, status=status.HTTP_400_BAD_REQUEST)

        campos_linea = {}
        for k in ('cuenta', 'doc_ref', 'observacion', 'cedula',
                  'centro_costo', 'doc_soporte', 'vr_debitos', 'vr_creditos'):
            if k in v:
                campos_linea[k] = v[k]

        if 'vr_debitos' in campos_linea and 'vr_creditos' not in campos_linea:
            campos_linea['vr_creditos'] = 0
        elif 'vr_creditos' in campos_linea and 'vr_debitos' not in campos_linea:
            campos_linea['vr_debitos'] = 0

        if 'fecha' in v:
            for f in filas:
                f.fecha = v['fecha']

        for f in filas:
            if f is fila:
                for k, val in campos_linea.items():
                    setattr(f, k, val)
            try:
                f.full_clean(exclude=['cod_comprob', 'num_comprob', 'item_comprob',
                                      'created_by', 'updated_by'])
            except DjangoValidationError as e:
                return Response({'detail': e.messages},
                                status=status.HTTP_400_BAD_REQUEST)
            f.updated_by = request.user

        for f in filas:
            campos = (list(campos_linea.keys())
                      if f is fila else []) + (['fecha'] if 'fecha' in v else [])
            f.save(update_fields=campos + ['updated_by', 'updated_at'])
        try:
            AuditLog.objects.create(
                user=request.user if request.user.is_authenticated else None,
                action='update',
                resource='MoviCont',
                resource_id=f'{v["cod_comprob"]}-{v["num_comprob"]}',
                after_data={'campos': list(campos_linea.keys()) + (['fecha'] if 'fecha' in v else [])},
                ip_address=request.META.get('HTTP_X_FORWARDED_FOR', request.META.get('REMOTE_ADDR')),
                user_agent=request.META.get('HTTP_USER_AGENT', '')[:500],
                endpoint=request.path,
                http_method=request.method,
            )
        except Exception:
            pass
        return Response(MoviContSerializer(fila).data)

    @action(detail=False, methods=['post'], url_path='editar-lineas')
    def editar_lineas(self, request):
        """Edita varias líneas de un movimiento en una sola llamada.
        Body: { lineas: [{cod_comprob, num_comprob, item_comprob, ...}, ...],
                fecha?: 'YYYY-MM-DD' }
        Si se envía 'fecha' a nivel raíz, se aplica a TODAS las líneas del movimiento."""
        lineas_data = request.data.get('lineas')
        fecha_global = request.data.get('fecha')
        if not isinstance(lineas_data, list) or len(lineas_data) == 0:
            return Response({'detail': 'Se requiere una lista "lineas" no vacía.'},
                            status=status.HTTP_400_BAD_REQUEST)

        first = lineas_data[0]
        cod = first.get('cod_comprob')
        num = first.get('num_comprob')
        if not cod or num is None:
            return Response({'detail': 'Faltan cod_comprob o num_comprob.'},
                            status=status.HTTP_400_BAD_REQUEST)

        filas_map = {}
        for f in self.get_queryset_editable().filter(cod_comprob__codigo=cod, num_comprob=num):
            filas_map[f.item_comprob] = f
        if not filas_map:
            return self._respuesta_bloqueado(request, cod, num)

        error_mov = validar_fecha_cierre(request.user, next(iter(filas_map.values())).fecha,
                                         accion='modificar movimientos')
        if error_mov:
            return Response({'detail': error_mov}, status=status.HTTP_400_BAD_REQUEST)
        if fecha_global:
            from datetime import date as _date
            try:
                fv = _date.fromisoformat(fecha_global)
            except (ValueError, TypeError):
                return Response({'detail': 'Fecha inválida.'},
                                status=status.HTTP_400_BAD_REQUEST)
            error_fecha = validar_fecha_cierre(request.user, fv,
                                               accion='cambiar la fecha a un movimiento')
            if error_fecha:
                return Response({'detail': error_fecha}, status=status.HTTP_400_BAD_REQUEST)
            for f in filas_map.values():
                f.fecha = fv

        errores = []
        guardadas = []
        for idx, ld in enumerate(lineas_data):
            it = ld.get('item_comprob')
            fila = filas_map.get(it)
            if fila is None:
                if self.get_queryset().filter(cod_comprob__codigo=cod,
                                              num_comprob=num,
                                              item_comprob=it).exists():
                    return self._respuesta_bloqueado(request, cod, num, it)
                errores.append(f'Línea {idx+1}: item_comprob {it} no encontrada.')
                continue
            ser = MoviContUpdateSerializer(data=ld, context={'request': request})
            if not ser.is_valid():
                errores.append(f'Línea {idx+1} (item {it}): {ser.errors}')
                continue
            v = ser.validated_data
            for k in ('cuenta', 'doc_ref', 'observacion', 'cedula',
                      'centro_costo', 'doc_soporte', 'vr_debitos', 'vr_creditos'):
                if k in v:
                    setattr(fila, k, v[k])
            if 'vr_debitos' in v and 'vr_creditos' not in v:
                fila.vr_creditos = 0
            elif 'vr_creditos' in v and 'vr_debitos' not in v:
                fila.vr_debitos = 0
            try:
                fila.full_clean(exclude=['cod_comprob', 'num_comprob', 'item_comprob',
                                         'created_by', 'updated_by'])
            except DjangoValidationError as e:
                errores.append(f'Línea {idx+1} (item {it}): {e.messages}')
                continue
            fila.updated_by = request.user
            guardadas.append(fila)

        if errores:
            return Response({'detail': errores},
                            status=status.HTTP_400_BAD_REQUEST)

        MoviCont.objects.bulk_update(
            guardadas,
            ['fecha', 'cuenta', 'doc_ref', 'observacion', 'cedula',
             'centro_costo', 'doc_soporte', 'vr_debitos', 'vr_creditos',
             'updated_by', 'updated_at'],
        )
        return Response({'detail': f'{len(guardadas)} línea(s) actualizada(s).',
                         'ok': True})

    @action(detail=False, methods=['post'], url_path='agregar-linea')
    def agregar_linea(self, request):
        """Agrega una nueva línea a un movimiento contable existente."""
        serializer = MoviContAddLineSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        v = serializer.validated_data

        filas = list(self.get_queryset_editable().filter(
            cod_comprob__codigo=v['cod_comprob'], num_comprob=v['num_comprob']))
        if not filas:
            return self._respuesta_bloqueado(
                request, v['cod_comprob'], v['num_comprob'])

        fecha = filas[0].fecha
        error_mov = validar_fecha_cierre(request.user, fecha, accion='modificar movimientos')
        if error_mov:
            return Response({'detail': error_mov}, status=status.HTTP_400_BAD_REQUEST)

        max_item = max(f.item_comprob for f in filas)
        comprobante = filas[0].cod_comprob
        cuenta = v['cuenta']
        cedula = v.get('cedula')
        centro_costo = v.get('centro_costo')
        vr_debitos = v.get('vr_debitos', 0) or 0
        vr_creditos = v.get('vr_creditos', 0) or 0

        fila = MoviCont(
            cod_comprob=comprobante,
            num_comprob=v['num_comprob'],
            item_comprob=max_item + 1,
            fecha=fecha,
            cuenta=cuenta,
            doc_ref=v.get('doc_ref', ''),
            observacion=v.get('observacion', ''),
            cedula=cedula,
            centro_costo=centro_costo,
            doc_soporte=v.get('doc_soporte', ''),
            vr_debitos=vr_debitos,
            vr_creditos=vr_creditos,
            created_by=request.user,
            updated_by=request.user,
        )
        try:
            fila.full_clean(exclude=['created_by', 'updated_by'])
        except DjangoValidationError as e:
            return Response({'detail': e.messages}, status=status.HTTP_400_BAD_REQUEST)
        fila.save()

        try:
            AuditLog.objects.create(
                user=request.user if request.user.is_authenticated else None,
                action='create',
                resource='MoviCont',
                resource_id=f'{v["cod_comprob"]}-{v["num_comprob"]}',
                after_data=MoviContSerializer(fila).data,
                ip_address=request.META.get('HTTP_X_FORWARDED_FOR', request.META.get('REMOTE_ADDR')),
                user_agent=request.META.get('HTTP_USER_AGENT', '')[:500],
                endpoint=request.path,
                http_method=request.method,
            )
        except Exception:
            pass

        return Response(MoviContSerializer(fila).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], url_path='eliminar')
    def eliminar(self, request):
        cod_comprob = request.data.get('cod_comprob')
        num_comprob = request.data.get('num_comprob')
        if not cod_comprob or num_comprob is None:
            return Response({'detail': 'Faltan cod_comprob y num_comprob.'},
                            status=status.HTTP_400_BAD_REQUEST)
        filas = self.get_queryset().filter(
            cod_comprob__codigo=cod_comprob, num_comprob=num_comprob
        )
        if not filas.exists():
            return Response({'detail': 'No se encontró el movimiento.'},
                            status=status.HTTP_404_NOT_FOUND)
        if self.get_queryset_editable().filter(
                cod_comprob__codigo=cod_comprob,
                num_comprob=num_comprob).count() != filas.count():
            return self._respuesta_bloqueado(request, cod_comprob, num_comprob)
        error_cierre = validar_fecha_cierre(request.user, filas.first().fecha,
                                            accion='eliminar movimientos')
        if error_cierre:
            return Response({'detail': error_cierre}, status=status.HTTP_400_BAD_REQUEST)
        filas.delete()
        return Response({'detail': 'Movimiento eliminado.'})

    @action(detail=False, methods=['post'], url_path='anular')
    def anular(self, request):
        cod_comprob = request.data.get('cod_comprob')
        num_comprob = request.data.get('num_comprob')
        if not cod_comprob or num_comprob is None:
            return Response({'detail': 'Faltan cod_comprob y num_comprob.'},
                            status=status.HTTP_400_BAD_REQUEST)
        filas = self.get_queryset().filter(
            cod_comprob__codigo=cod_comprob, num_comprob=num_comprob
        )
        if not filas.exists():
            return Response({'detail': 'No se encontró el movimiento.'},
                            status=status.HTTP_404_NOT_FOUND)
        if self.get_queryset_editable().filter(
                cod_comprob__codigo=cod_comprob,
                num_comprob=num_comprob).count() != filas.count():
            return self._respuesta_bloqueado(request, cod_comprob, num_comprob)
        error_cierre = validar_fecha_cierre(request.user, filas.first().fecha,
                                            accion='anular movimientos')
        if error_cierre:
            return Response({'detail': error_cierre}, status=status.HTTP_400_BAD_REQUEST)
        for f in filas:
            valor = f.vr_debitos if f.vr_debitos > 0 else f.vr_creditos
            tipo  = 'VrDb' if f.vr_debitos > 0 else 'VrCr'
            prefijo = f'ANULADO {tipo}.{valor:.2f}'
            nueva_obs = f'{prefijo} {f.observacion}'.strip()[:200]
            f.observacion = nueva_obs
            f.vr_debitos  = 0
            f.vr_creditos = 0
            f.save(update_fields=['observacion', 'vr_debitos', 'vr_creditos'])
        return Response({'detail': 'Movimiento anulado.'})

    @action(detail=False, methods=['post'], url_path='cierre-periodo/propuesta')
    def cierre_periodo_propuesta(self, request):
        """Agrupa cuentas 4/5 y presenta el asiento de cierre sin escribir."""
        try:
            propuesta = generar_propuesta(request.data)
            numero = siguiente_numero(propuesta['cod_comprob'])
            propuesta['registros'] = asignar_numero(propuesta['registros'], numero)
            propuesta['num_comprob'] = numero
            return Response(propuesta)
        except CierrePeriodoError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='cierre-periodo/exportar')
    def cierre_periodo_exportar(self, request):
        """Simula o importa el cierre; en modo real todo se revierte si hay errores."""
        simular = request.data.get('simular') in (True, 1, '1', 'true', 'True')
        try:
            with transaction.atomic():
                propuesta = generar_propuesta(request.data)
                if propuesta['cierre_existente']:
                    raise CierrePeriodoError(
                        'Ya existe un cierre con el mismo libro, fecha y DocRef. '
                        'Genere una propuesta con otros parámetros.')
                if not propuesta['registros']:
                    raise CierrePeriodoError('No hay líneas de cierre para importar.')

                comprobante = Comprobante.objects.select_for_update().get(
                    codigo=propuesta['cod_comprob'], deleted=False)
                numero = (siguiente_numero(comprobante.codigo) if simular
                          else comprobante.next_number())
                registros = asignar_numero(propuesta['registros'], numero)
                resultado = importar_registros(
                    request.user, registros, 'solo_nuevos', simular)
                resultado.update({
                    **propuesta,
                    'registros': registros,
                    'num_comprob': numero,
                })
                if not simular and resultado['errores']:
                    transaction.set_rollback(True)
                    return Response(resultado, status=status.HTTP_400_BAD_REQUEST)
                return Response(resultado)
        except CierrePeriodoError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except Comprobante.DoesNotExist:
            return Response({'detail': 'El libro de cierre ya no existe.'},
                            status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='importar')
    def importar(self, request):
        modo      = request.data.get('modo')
        registros = request.data.get('registros')
        simular   = bool(request.data.get('simular'))
        if modo not in ('solo_nuevos', 'reemplazar', 'ambos'):
            return Response(
                {'detail': "Modo inválido. Use 'solo_nuevos', 'reemplazar' o 'ambos'."},
                status=status.HTTP_400_BAD_REQUEST)
        if not isinstance(registros, list) or not registros:
            return Response({'detail': 'No se recibieron registros.'},
                            status=status.HTTP_400_BAD_REQUEST)
        return Response(importar_registros(request.user, registros, modo, simular))
