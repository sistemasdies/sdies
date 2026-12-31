"""Servicio del reporte Libro Diario (renglones de MoviCont con resumen por cuenta)."""
from decimal import Decimal

from django.db.models import Sum

from apps.accounting.models import MoviCont
from apps.reports.services.auxiliares import _neto, _nombre_corto, _str

CERO = Decimal('0')

# Columnas ordenables del detalle -> campo ORM
CAMPOS_ORDEN = {
    'fecha':        'fecha',
    'cod_comprob':  'cod_comprob_id',
    'num_comprob':  'num_comprob',
    'item_comprob': 'item_comprob',
    'cuenta':       'cuenta_id',
    'centro_costo': 'centro_costo_id',
    'doc_ref':      'doc_ref',
    'tercero':      'cedula_id',
    'descripcion':  'observacion',
    'debito':       'vr_debitos',
    'credito':      'vr_creditos',
}

DESEMPATE = ('fecha', 'cod_comprob_id', 'num_comprob', 'item_comprob')


def _base(fecha_desde, fecha_hasta, comprobantes, centros, scope):
    qs = MoviCont.objects.filter(deleted=False)
    if comprobantes:
        qs = qs.filter(cod_comprob__codigo__in=comprobantes)
    if centros:
        qs = qs.filter(centro_costo__codigo__in=centros)
    if scope.get('centros_costo') is not None:
        qs = qs.filter(centro_costo__codigo__in=scope['centros_costo'])
    if fecha_desde:
        qs = qs.filter(fecha__gte=fecha_desde)
    if fecha_hasta:
        qs = qs.filter(fecha__lte=fecha_hasta)
    return qs


def libro_diario(fecha_desde=None, fecha_hasta=None, comprobantes=(), centros=(),
                 con_saldo_anterior=False, orden='fecha', dir_orden='asc',
                 scope=None) -> dict:
    """Detalle de movimientos contables y resumen acumulado por cuenta + centro de costo.

    El saldo anterior se calcula con los mismos filtros sobre fecha < fecha_desde
    y aplica la naturaleza de la cuenta (igual que Auxiliares).
    """
    scope = scope or {}
    qs = _base(fecha_desde, fecha_hasta, comprobantes, centros, scope)

    campo = CAMPOS_ORDEN.get(orden, 'fecha')
    prefijo = '-' if dir_orden == 'desc' else ''
    campos_orden = [prefijo + campo] + [c for c in DESEMPATE if c != campo]
    filas_obj = list(qs.select_related(
        'cuenta', 'cedula', 'cod_comprob', 'centro_costo'
    ).order_by(*campos_orden))

    # Saldo anterior por (cuenta, centro de costo), mismos filtros, fecha < desde
    saldos_ini = {}
    if con_saldo_anterior and fecha_desde:
        qs_ini = _base(None, None, comprobantes, centros, scope).filter(
            fecha__lt=fecha_desde)
        for r in qs_ini.values('cuenta__codigo', 'centro_costo__codigo').annotate(
                deb=Sum('vr_debitos'), cre=Sum('vr_creditos')):
            key = (r['cuenta__codigo'], r['centro_costo__codigo'] or '')
            saldos_ini[key] = _neto(
                r['cuenta__codigo'], r['deb'] or CERO, r['cre'] or CERO)

    filas = []
    resumen = {}
    total_deb = CERO
    total_cre = CERO

    for f in filas_obj:
        codigo = f.cuenta_id
        centro = f.centro_costo_id or ''
        filas.append({
            'fecha':             f.fecha.isoformat(),
            'cod_comprob':       f.cod_comprob_id,
            'num_comprob':       f.num_comprob,
            'item_comprob':      f.item_comprob,
            'cuenta':            codigo,
            'cuenta_descripcion': f.cuenta.descripcion if f.cuenta else '',
            'centro_costo':      centro,
            'cc_descripcion':    f.centro_costo.descripcion if f.centro_costo else '',
            'doc_ref':           f.doc_ref or '',
            'cedula':            f.cedula_id or '',
            'tercero_nombre':    _nombre_corto(f.cedula) if f.cedula else '',
            'descripcion':       f.observacion or '',
            'debito':            _str(f.vr_debitos),
            'credito':           _str(f.vr_creditos),
        })

        r = resumen.setdefault((codigo, centro), {
            'cuenta': codigo,
            'descripcion': f.cuenta.descripcion if f.cuenta else '',
            'centro_costo': centro,
            'cc_descripcion': f.centro_costo.descripcion if f.centro_costo else '',
            'debitos': CERO,
            'creditos': CERO,
        })
        r['debitos'] += f.vr_debitos
        r['creditos'] += f.vr_creditos
        total_deb += f.vr_debitos
        total_cre += f.vr_creditos

    resumen_final = []
    for key in sorted(resumen):
        codigo, centro = key
        r = resumen[key]
        ini = saldos_ini.get(key, CERO) if con_saldo_anterior else CERO
        resumen_final.append({
            'cuenta':         codigo,
            'descripcion':    r['descripcion'],
            'centro_costo':   centro,
            'cc_descripcion': r['cc_descripcion'],
            'saldo_inicial':  _str(ini),
            'total_debitos':  _str(r['debitos']),
            'total_creditos': _str(r['creditos']),
            'saldo':          _str(ini + _neto(codigo, r['debitos'], r['creditos'])),
        })

    return {
        'fecha_desde':        fecha_desde.isoformat() if fecha_desde else None,
        'fecha_hasta':        fecha_hasta.isoformat() if fecha_hasta else None,
        'con_saldo_anterior': con_saldo_anterior,
        'orden':              orden if orden in CAMPOS_ORDEN else 'fecha',
        'dir':                dir_orden if dir_orden in {'asc', 'desc'} else 'asc',
        'filas':              filas,
        'resumen':            resumen_final,
        'total_debitos':      _str(total_deb),
        'total_creditos':     _str(total_cre),
    }
