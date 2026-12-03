"""Emparejamiento de extractos bancarios contra terceros y reglas de cuenta.

Sin dependencias externas: normalización con unicodedata + similitud de tokens
(coeficiente de Dice). Pensado para español (nombres/razón social).
"""
import re
import unicodedata
from decimal import Decimal, InvalidOperation

# ── Utilidades de texto ────────────────────────────────────────────────────

def normalizar(texto):
    """Minúsculas, sin tildes, sin signos, espacios colapsados."""
    s = str(texto or '').lower()
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    s = re.sub(r'[^a-z0-9\s]', ' ', s)
    return ' '.join(s.split())


def tokens(texto):
    return normalizar(texto).split()


def extraer_documentos(texto):
    """Cédulas/NIT candidatos (6 a 12 dígitos) presentes en el texto."""
    s = str(texto or '')
    return list(dict.fromkeys(re.findall(r'\b\d{6,12}\b', s)))


def _dice(a_tokens, b_tokens):
    """Coeficiente de Dice (0-100) entre dos conjuntos de tokens."""
    if not a_tokens or not b_tokens:
        return 0
    A = set(a_tokens)
    B = set(b_tokens)
    inter = len(A & B)
    return round(200.0 * inter / (len(A) + len(B)))


# ── Índices para búsqueda rápida ───────────────────────────────────────────

def construir_indice_terceros(terceros):
    """Precalcula, por tercero, sus variantes normalizadas de nombre.

    `terceros` es una lista de dicts con `cedula`, `razon_social`, `nombre1`,
    `nombre2`, `apellido1`, `apellido2`.
    """
    indice = []
    for t in terceros:
        variantes = []
        razon = normalizar(t.get('razon_social'))
        if razon:
            variantes.append(razon)
        # Nombre completo (nombre1 nombre2 apellido1 apellido2)
        completo = ' '.join(filter(None, [
            t.get('nombre1'), t.get('nombre2'),
            t.get('apellido1'), t.get('apellido2')]))
        completo = normalizar(completo)
        if completo:
            variantes.append(completo)
        # Apellido + nombre (orden frecuente en extractos)
        alterno = normalizar(' '.join(filter(None, [
            t.get('apellido1'), t.get('nombre1')])))
        if alterno and alterno not in variantes:
            variantes.append(alterno)

        indice.append({
            'cedula': str(t.get('cedula') or ''),
            'nombre': t.get('nombre_completo') or completo or str(t.get('cedula')),
            'variantes': [v.split() for v in variantes if v],
        })
    return indice


def construir_indice_cuentas_contraparte(cuentas):
    """Mapea número de cuenta normalizado -> [cédulas de terceros]."""
    mapa = {}
    for c in cuentas:
        clave = normalizar(c['numero_cuenta'])
        if not clave:
            continue
        mapa.setdefault(clave, [])
        cedula = str(c.get('tercero') or '')
        if cedula and cedula not in mapa[clave]:
            mapa[clave].append(cedula)
    return mapa


# ── Emparejamiento ─────────────────────────────────────────────────────────

def _score_nombre(texto_tokens, tercero):
    """Mejor similitud del texto contra las variantes de nombre del tercero."""
    mejor = 0
    for vt in tercero['variantes']:
        s = _dice(texto_tokens, vt)
        # Si todas las palabras del nombre aparecen dentro del texto,
        # el nombre está claramente embebido: puntaje alto.
        if vt and all(w in texto_tokens for w in vt):
            s = max(s, 95)
        mejor = max(mejor, s)
    return mejor


def buscar_terceros(texto, indice, mapa_cuentas=None, cuenta_contraparte='',
                    max_resultados=5):
    """Devuelve candidatos ordenados por precisión (0-100).

    Señales combinadas:
      1. documento (cédula/NIT) exacto en el texto -> 100.
      2. cuenta de contraparte aprendida -> 88 (pista no confiable).
      3. similitud de nombre -> Dice.
    """
    texto_tokens = tokens(texto)
    documentos = extraer_documentos(texto)

    puntajes = {}  # cedula -> {precision, via_documento, via_cuenta, via_nombre}

    def anotar(cedula, precision, via):
        actual = puntajes.get(cedula)
        if actual is None or precision > actual['precision']:
            puntajes[cedula] = {
                'precision': precision, 'via_documento': via == 'documento',
                'via_cuenta': via == 'cuenta', 'via_nombre': via == 'nombre',
            }

    # 1. Documento exacto
    for doc in documentos:
        for t in indice:
            if t['cedula'] == doc:
                anotar(doc, 100, 'documento')

    # 2. Cuenta de contraparte aprendida
    if cuenta_contraparte and mapa_cuentas:
        clave = normalizar(cuenta_contraparte)
        for cedula in mapa_cuentas.get(clave, []):
            anotar(cedula, 88, 'cuenta')

    # 3. Similitud de nombre
    for t in indice:
        s = _score_nombre(texto_tokens, t)
        if s > 0:
            anotar(t['cedula'], s, 'nombre')

    resultado = []
    for t in indice:
        p = puntajes.get(t['cedula'])
        if not p:
            continue
        resultado.append({
            'cedula': t['cedula'],
            'nombre_completo': t['nombre'],
            'precision': p['precision'],
            'via_documento': p['via_documento'],
            'via_cuenta': p['via_cuenta'],
            'via_nombre': p['via_nombre'],
        })

    resultado.sort(key=lambda r: (-r['precision'], r['nombre_completo']))
    return resultado[:max_resultados]


# ── Sugerencia de cuenta ───────────────────────────────────────────────────

def _palabras_clave(patron):
    """Divide el campo 'Concepto' en palabras clave normalizadas.

    Se separa por coma o punto y coma; así 'Diezmo, diezmos, tiende, dime'
    produce ['diezmo', 'diezmos', 'tiende', 'dime'].
    """
    return [p for p in (normalizar(x) for x in re.split(r'[,;]', patron or '')) if p]


def construir_indice_reglas(reglas):
    """Separa las reglas por tercero y por patrón (normalizado)."""
    por_tercero = {}
    por_patron = []
    for r in reglas:
        tercero = str(r.get('tercero') or '')
        if tercero:
            por_tercero.setdefault(tercero, []).append(r)
        palabras = _palabras_clave(r.get('patron'))
        if palabras:
            por_patron.append({
                'palabras': palabras,
                'cuenta': r.get('cuenta'),
                'centro_costo': r.get('centro_costo'),
                'prioridad': r.get('prioridad', 0),
                'valor': r.get('valor'),
            })
    por_patron.sort(key=lambda r: -r['prioridad'])
    return por_tercero, por_patron


def _coincide_valor(regla, monto):
    """Devuelve 'exacta' si el valor de la regla coincide con el monto,
    'general' si la regla no tiene valor (aplica a cualquier monto), o None."""
    v = regla.get('valor')
    if v is None:
        return 'general'
    try:
        if Decimal(str(v)) == Decimal(str(monto or 0)):
            return 'exacta'
    except (InvalidOperation, ValueError, TypeError):
        pass
    return None


def sugerir_cuenta(descripcion, referencia, tercero_cedula, monto,
                   por_tercero, por_patron):
    """Devuelve (cuenta, centro_costo, origen) o (None, None, None).

    El centro de costo solo viene si la regla elegida (o la otra regla que
    coincide) lo tiene definido.
    """
    texto = normalizar(f"{descripcion} {referencia}")

    def _cc(elegida, alternativa):
        if not elegida:
            return None
        return elegida.get('centro_costo') or (
            alternativa.get('centro_costo') if alternativa else None)

    # 1. Reglas del tercero emparejado: prefiere la de valor exacto, luego la
    #    general (sin valor).
    if tercero_cedula and tercero_cedula in por_tercero:
        exacta = general = None
        for regla in por_tercero[tercero_cedula]:
            r = _coincide_valor(regla, monto)
            if r == 'exacta' and exacta is None:
                exacta = regla
            elif r == 'general' and general is None:
                general = regla
        elegida = exacta or general
        if elegida:
            otra = general if elegida is exacta else exacta
            return elegida.get('cuenta'), _cc(elegida, otra), 'tercero'

    # 2. Regla por concepto: cualquiera de las palabras clave contenida en el
    #    texto (subcadena) es un indicio alto de la cuenta.
    exacta = general = None
    for regla in por_patron:
        if not any(p in texto for p in regla['palabras']):
            continue
        r = _coincide_valor(regla, monto)
        if r == 'exacta' and exacta is None:
            exacta = regla
        elif r == 'general' and general is None:
            general = regla
    elegida = exacta or general
    if elegida:
        otra = general if elegida is exacta else exacta
        return elegida['cuenta'], _cc(elegida, otra), 'concepto'
    return None, None, None
