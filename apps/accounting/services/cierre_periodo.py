"""Propuesta del asiento de cierre de cuentas de resultado (clases 4 y 5)."""
from datetime import datetime
from decimal import Decimal

from django.db.models import Max, Q, Sum

from apps.accounting.models import (
    CentroCosto, Comprobante, Cuenta, MoviCont, Tercero,
)

CERO = Decimal('0.00')


class CierrePeriodoError(Exception):
    """Parámetros inválidos o propuesta no importable."""


def _fecha(valor, nombre):
    texto = str(valor or '').strip()
    try:
        return datetime.strptime(texto, '%Y-%m-%d').date()
    except ValueError:
        raise CierrePeriodoError(f'{nombre} debe tener formato AAAA-MM-DD.')


def _texto(datos, campo, etiqueta, maximo=None):
    valor = str(datos.get(campo) or '').strip()
    if not valor:
        raise CierrePeriodoError(f'{etiqueta} es obligatorio.')
    if maximo and len(valor) > maximo:
        raise CierrePeriodoError(f'{etiqueta} no puede superar {maximo} caracteres.')
    return valor


def _dinero(valor):
    return f'{valor:.2f}'


def siguiente_numero(cod_comprob):
    """Número informativo; el definitivo se asigna con el comprobante bloqueado."""
    return (MoviCont.all_objects.filter(cod_comprob_id=cod_comprob)
            .aggregate(numero=Max('num_comprob'))['numero'] or 0) + 1


def asignar_numero(registros, num_comprob):
    return [
        {**registro, 'num_comprob': num_comprob, 'item_comprob': item}
        for item, registro in enumerate(registros, start=1)
    ]


def generar_propuesta(datos):
    fecha_desde = _fecha(datos.get('fecha_desde'), 'Fecha desde')
    fecha_hasta = _fecha(datos.get('fecha_hasta'), 'Fecha hasta')
    fecha_cierre = _fecha(datos.get('fecha_cierre'), 'Fecha del movimiento de cierre')
    if fecha_desde > fecha_hasta:
        raise CierrePeriodoError('Fecha desde no puede ser posterior a fecha hasta.')

    cuenta_cierre = _texto(datos, 'cuenta_cierre', 'Cuenta receptora')
    cod_comprob = _texto(datos, 'cod_comprob', 'Libro de cierre', 7)
    centro_cierre = _texto(datos, 'centro_cierre', 'Centro de costo receptor')
    tercero_cierre = _texto(datos, 'tercero_cierre', 'Tercero de cierre')
    observacion = _texto(datos, 'observacion', 'Observación', 200)

    if not Comprobante.objects.filter(
            codigo=cod_comprob, activo=True, deleted=False).exists():
        raise CierrePeriodoError(f"El libro '{cod_comprob}' no existe o está inactivo.")
    if not Cuenta.objects.filter(
            codigo=cuenta_cierre, es_detalle=True, is_active=True, deleted=False).exists():
        raise CierrePeriodoError(
            f"La cuenta receptora '{cuenta_cierre}' no existe, está inactiva o no es de detalle.")
    if cuenta_cierre.startswith(('4', '5')):
        raise CierrePeriodoError('La cuenta receptora no puede ser de clase 4 o 5.')
    if not CentroCosto.objects.filter(
            codigo=centro_cierre, is_active=True, deleted=False).exists():
        raise CierrePeriodoError(
            f"El centro de costo '{centro_cierre}' no existe o está inactivo.")
    if not Tercero.objects.filter(
            cedula=tercero_cierre, is_active=True, deleted=False).exists():
        raise CierrePeriodoError(
            f"El tercero '{tercero_cierre}' no existe o está inactivo.")

    anio = fecha_cierre.year
    doc_ref = f'CP{anio}'
    base = {
        'cod_comprob': cod_comprob,
        'num_comprob': 0,
        'item_comprob': 0,
        'doc_ref': doc_ref,
        'observacion': observacion,
        'doc_soporte': '.',
        'fecha': fecha_cierre.isoformat(),
    }
    advertencias = []
    cierre_existente = MoviCont.objects.filter(
        cod_comprob_id=cod_comprob, fecha=fecha_cierre, doc_ref=doc_ref).exists()
    if cierre_existente:
        advertencias.append(
            f'Ya existen movimientos con libro {cod_comprob}, fecha {fecha_cierre} y DocRef {doc_ref}. '
            'Verifique antes de importar para evitar duplicar el cierre.')

    agregados = list(
        MoviCont.objects.filter(
            fecha__gte=fecha_desde,
            fecha__lte=fecha_hasta,
        ).filter(
            Q(cuenta__codigo__startswith='4') | Q(cuenta__codigo__startswith='5')
        ).values('cuenta_id', 'centro_costo_id', 'cedula_id').annotate(
            debitos=Sum('vr_debitos'), creditos=Sum('vr_creditos'))
    )
    agregados.sort(key=lambda r: (
        r['cuenta_id'], r['centro_costo_id'] or '', r['cedula_id'] or ''))

    registros = []
    contrarias = []
    for grupo in agregados:
        cuenta = grupo['cuenta_id']
        debitos = grupo['debitos'] or CERO
        creditos = grupo['creditos'] or CERO
        vr_debitos = CERO
        vr_creditos = CERO

        if cuenta.startswith('4'):
            saldo = creditos - debitos
            if saldo > 0:
                vr_debitos = saldo
            elif saldo < 0:
                # Saldo deudor en una cuenta de ingresos: se cancela al crédito.
                vr_creditos = -saldo
                contrarias.append(cuenta)
        else:
            saldo = debitos - creditos
            if saldo > 0:
                vr_creditos = saldo
            elif saldo < 0:
                # Saldo acreedor en una cuenta de gastos: se cancela al débito.
                vr_debitos = -saldo
                contrarias.append(cuenta)

        if vr_debitos == 0 and vr_creditos == 0:
            continue
        registros.append({
            **base,
            'cuenta': cuenta,
            'cedula': grupo['cedula_id'] or '',
            'centro_costo': grupo['centro_costo_id'] or '',
            'vr_debitos': _dinero(vr_debitos),
            'vr_creditos': _dinero(vr_creditos),
        })

    if contrarias:
        advertencias.append(
            'Se cancelaron saldos contrarios en la(s) cuenta(s): '
            + ', '.join(sorted(set(contrarias))) + '.')

    total_debitos = sum(Decimal(r['vr_debitos']) for r in registros)
    total_creditos = sum(Decimal(r['vr_creditos']) for r in registros)
    resultado = total_debitos - total_creditos
    if resultado != 0:
        # La receptora equilibra el asiento: utilidad al crédito, pérdida al débito.
        registros.append({
            **base,
            'cuenta': cuenta_cierre,
            'cedula': tercero_cierre,
            'centro_costo': centro_cierre,
            'vr_debitos': _dinero(-resultado if resultado < 0 else CERO),
            'vr_creditos': _dinero(resultado if resultado > 0 else CERO),
        })
        total_debitos = sum(Decimal(r['vr_debitos']) for r in registros)
        total_creditos = sum(Decimal(r['vr_creditos']) for r in registros)
    elif agregados:
        advertencias.append(
            'El resultado del período es cero; no se requiere línea en la cuenta receptora.')

    if not registros:
        advertencias.append('No hay saldos de cuentas 4 o 5 para cerrar en el rango indicado.')

    return {
        'cod_comprob': cod_comprob,
        'cierre_existente': cierre_existente,
        'registros': registros,
        'grupos': len(agregados),
        'lineas_cancelacion': len(registros) - (1 if resultado != 0 else 0),
        'totales': {
            'debitos': _dinero(total_debitos),
            'creditos': _dinero(total_creditos),
            'diferencia': _dinero(total_debitos - total_creditos),
        },
        'advertencias': advertencias,
    }
