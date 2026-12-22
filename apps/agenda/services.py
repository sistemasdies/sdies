"""Generación de fechas para la recurrencia de eventos de la agenda.

Las fechas generadas son independientes entre sí: cada ocurrencia se guarda como
un ``Evento`` distinto (sin vínculo con el evento original). El ``tipo`` soportado
es:

- ``diaria``   : cada N días (``intervalo``).
- ``semanal``  : los días de semana indicados (``dias_semana``: 0=Lun..6=Dom).
- ``mensual``  : el día del mes indicado (``dia_mes``).
- ``anual``    : el mismo mes y día cada año.
- ``nsemana``  : el n-ésimo día de semana del mes (``ordinales`` 1..5 literales o
  ``ultimo``; ``dia_semana`` 0=Lun..6=Dom). Ej: "el 2º y 4º martes".
- ``cada``     : cada N días, semanas o meses (``cada_n`` y ``cada_unidad``).

El fin de la serie se define con ``fin``: ``{tipo: 'ocurrencias', n: N}`` o
``{tipo: 'fecha', hasta: 'AAAA-MM-DD'}``. Si no se indica, se usa un número de
ocurrencias por defecto según el tipo.
"""
import calendar
from datetime import date, timedelta

MAX_OCURRENCIAS = 1000

_DEFAULT_OCURRENCIAS = {
    'diaria': 30,
    'semanal': 52,
    'mensual': 12,
    'anual': 5,
    'nsemana': 12,
    'cada': 30,
}


def _fin(spec, tipo):
    fin = spec.get('fin') or {}
    if fin.get('tipo') == 'fecha':
        try:
            hasta = date.fromisoformat(str(fin.get('hasta')))
        except (TypeError, ValueError):
            return ('fecha', None)
        return ('fecha', hasta)
    if fin.get('tipo') == 'ocurrencias':
        try:
            n = int(fin.get('n') or 0)
        except (TypeError, ValueError):
            n = 0
        return ('ocurrencias', n)
    return ('ocurrencias', _DEFAULT_OCURRENCIAS.get(tipo, 12))


def _dia_de_mes(y, m, dia):
    """Devuelve el ``dia`` del mes, recortado al último día si el mes es corto."""
    ultimo = calendar.monthrange(y, m)[1]
    return date(y, m, min(max(1, dia), ultimo))


def _nesimo_dia_semana(y, m, dia_semana, n):
    """n-ésimo ``dia_semana`` del mes, o ``None`` si no existe."""
    first = date(y, m, 1)
    offset = (dia_semana - first.weekday()) % 7
    d = first + timedelta(days=offset + 7 * (n - 1))
    return d if d.month == m else None


def _ultimo_dia_semana(y, m, dia_semana):
    """Último ``dia_semana`` (0=Lun..6=Dom) del mes."""
    last = date(y, m, calendar.monthrange(y, m)[1])
    return last - timedelta(days=(last.weekday() - dia_semana) % 7)


def _gen_diaria(inicio, spec, fin_tipo, fin_val):
    try:
        intervalo = max(1, int(spec.get('intervalo') or 1))
    except (TypeError, ValueError):
        intervalo = 1
    fechas = []
    d = inicio + timedelta(days=intervalo)
    while True:
        if fin_tipo == 'fecha' and (fin_val is None or d > fin_val):
            break
        if len(fechas) >= MAX_OCURRENCIAS:
            break
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break
        fechas.append(d)
        d += timedelta(days=intervalo)
    return fechas


def _gen_semanal(inicio, spec, fin_tipo, fin_val):
    dias = {int(x) for x in (spec.get('dias_semana') or [])}
    if not dias:
        return []
    fechas = []
    d = inicio + timedelta(days=1)
    while True:
        if fin_tipo == 'fecha' and (fin_val is None or d > fin_val):
            break
        if len(fechas) >= MAX_OCURRENCIAS:
            break
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break
        if d.weekday() in dias:
            fechas.append(d)
        d += timedelta(days=1)
    return fechas


def _gen_mensual(inicio, spec, fin_tipo, fin_val):
    try:
        dia = int(spec.get('dia_mes') or inicio.day)
    except (TypeError, ValueError):
        dia = inicio.day
    fechas = []
    y, m = inicio.year, inicio.month
    while True:
        if fin_tipo == 'fecha' and (fin_val is None or date(y, m, 1) > fin_val):
            break
        if len(fechas) >= MAX_OCURRENCIAS:
            break
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break
        d = _dia_de_mes(y, m, dia)
        if d > inicio:
            if fin_tipo == 'fecha' and d > fin_val:
                break
            fechas.append(d)
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return fechas


def _gen_anual(inicio, spec, fin_tipo, fin_val):
    fechas = []
    y = inicio.year + 1
    while True:
        if fin_tipo == 'fecha' and (fin_val is None or date(y, inicio.month, 1) > fin_val):
            break
        if len(fechas) >= MAX_OCURRENCIAS:
            break
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break
        d = _dia_de_mes(y, inicio.month, inicio.day)
        if fin_tipo == 'fecha' and d > fin_val:
            break
        fechas.append(d)
        y += 1
    return fechas


def _gen_nsemana(inicio, spec, fin_tipo, fin_val):
    ordinales = set()
    for valor in spec.get('ordinales') or []:
        if isinstance(valor, str) and valor.strip().lower() == 'ultimo':
            ordinales.add('ultimo')
            continue
        try:
            ordinal = int(valor)
        except (TypeError, ValueError):
            continue
        if 1 <= ordinal <= 5:
            ordinales.add(ordinal)
    if not ordinales:
        return []
    try:
        dia_semana = int(spec.get('dia_semana')
                         if spec.get('dia_semana') is not None else inicio.weekday())
    except (TypeError, ValueError):
        dia_semana = inicio.weekday()

    fechas = []
    y, m = inicio.year, inicio.month
    while True:
        if fin_tipo == 'fecha' and (fin_val is None or date(y, m, 1) > fin_val):
            break
        if len(fechas) >= MAX_OCURRENCIAS:
            break
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break

        candidatos = set()
        for ordinal in ordinales:
            if ordinal == 'ultimo':
                d = _ultimo_dia_semana(y, m, dia_semana)
            else:
                d = _nesimo_dia_semana(y, m, dia_semana, ordinal)
            if d is not None:
                candidatos.add(d)

        for d in sorted(candidatos):
            if d <= inicio:
                continue
            if fin_tipo == 'fecha' and d > fin_val:
                break
            fechas.append(d)
            if len(fechas) >= MAX_OCURRENCIAS:
                break
            if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
                break
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return fechas


def _gen_cada(inicio, spec, fin_tipo, fin_val):
    valor_n = spec.get('cada_n')
    try:
        n = int(valor_n)
    except (TypeError, ValueError, OverflowError):
        return []
    unidad = spec.get('cada_unidad')
    entero_invalido = not isinstance(valor_n, str) and valor_n != n
    if (isinstance(valor_n, bool) or entero_invalido or n < 1
            or unidad not in {'dias', 'semanas', 'meses'}):
        return []

    fechas = []
    indice = 1
    while len(fechas) < MAX_OCURRENCIAS:
        if fin_tipo == 'ocurrencias' and len(fechas) >= fin_val:
            break
        if unidad == 'meses':
            mes = inicio.month - 1 + n * indice
            y = inicio.year + mes // 12
            m = mes % 12 + 1
            d = _dia_de_mes(y, m, inicio.day)
        else:
            dias = n * indice * (7 if unidad == 'semanas' else 1)
            d = inicio + timedelta(days=dias)
        if fin_tipo == 'fecha' and (fin_val is None or d > fin_val):
            break
        fechas.append(d)
        indice += 1
    return fechas


def generar_fechas_recurrencia(fecha_inicio, spec):
    """Lista de fechas futuras (todas > ``fecha_inicio``) según el patrón."""
    if not isinstance(spec, dict):
        return []
    tipo = spec.get('tipo')
    fin_tipo, fin_val = _fin(spec, tipo)
    if fin_tipo == 'fecha' and fin_val is None:
        return []

    if tipo == 'diaria':
        return _gen_diaria(fecha_inicio, spec, fin_tipo, fin_val)
    if tipo == 'semanal':
        return _gen_semanal(fecha_inicio, spec, fin_tipo, fin_val)
    if tipo == 'mensual':
        return _gen_mensual(fecha_inicio, spec, fin_tipo, fin_val)
    if tipo == 'anual':
        return _gen_anual(fecha_inicio, spec, fin_tipo, fin_val)
    if tipo == 'nsemana':
        return _gen_nsemana(fecha_inicio, spec, fin_tipo, fin_val)
    if tipo == 'cada':
        return _gen_cada(fecha_inicio, spec, fin_tipo, fin_val)
    return []
