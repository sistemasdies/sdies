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

    Se separa por coma o punto y semicolon; así 'Diezmo, diezmos, tiende, dime'
    produce ['diezmo', 'diezmos', 'tiende', 'dime']. Cada elemento puede ser
    una palabra o una frase.
    """
    return [p for p in (normalizar(x) for x in re.split(r'[,;]', patron or '')) if p]


def _contiene_palabra(texto_tokens, palabra_tokens):
    """True si `palabra_tokens` aparece como secuencia contigua en el texto.

    Así 'la decima parte' no coincide con 'la decima y despues parte' y 'dime'
    no coincide con 'dimes'.
    """
    n, m = len(texto_tokens), len(palabra_tokens)
    if not m or m > n:
        return False
    for i in range(n - m + 1):
        if texto_tokens[i:i + m] == palabra_tokens:
            return True
    return False


def construir_indice_reglas(reglas):
    """Separa las reglas por palabras clave y por tercero (normalizado).

    Una regla con `patron` es una regla por palabras clave: el patron es el
    criterio y `tercero` (si existe) es una salida a asignar. Una regla sin
    `patron` pero con `tercero` es una regla por tercero (la de "Recordar"):
    el tercero es el criterio.
    """
    por_tercero = {}
    por_patron = []
    for r in reglas:
        palabras = _palabras_clave(r.get('patron'))
        tercero = str(r.get('tercero') or '')
        if palabras:
            por_patron.append({
                'palabras': [p.split() for p in palabras],
                'tercero': tercero or None,
                'cuenta': r.get('cuenta'),
                'centro_costo': r.get('centro_costo'),
                'prioridad': r.get('prioridad', 0),
                'valor': r.get('valor'),
            })
        elif tercero:
            por_tercero.setdefault(tercero, []).append(r)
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


def _elegir_regla(reglas, monto):
    """Elige la regla de valor exacto o, si no hay, la general.

    Devuelve (elegida, alternativa) donde `alternativa` es la otra regla que
    coincide (para completar el centro de costo si hiciera falta).
    """
    exacta = general = None
    for regla in reglas:
        r = _coincide_valor(regla, monto)
        if r == 'exacta' and exacta is None:
            exacta = regla
        elif r == 'general' and general is None:
            general = regla
    elegida = exacta or general
    alternativa = None
    if elegida is not None:
        alternativa = general if elegida is exacta else exacta
    return elegida, alternativa


def sugerir_cuenta(descripcion, referencia, tercero_cedula, monto,
                   por_tercero, por_patron):
    """Devuelve (cuenta, centro_costo, tercero_sugerido, origen).

    Precedencia:
      1. Reglas por palabras clave: mandan sus salidas (tercero, cuenta y/o
         centro de costo).
      2. Reglas por tercero: solo rellenan los campos que las palabras clave
         no hayan definido.

    `tercero_sugerido` solo se devuelve cuando una regla por palabras clave
    asigna el tercero; sobrescribe el tercero detectado automáticamente.
    """
    texto_tokens = tokens(f"{descripcion} {referencia}")

    cuenta = centro_costo = tercero_sugerido = None
    origen = None

    # 1. Palabras clave (tienen preferencia).
    coincidentes = [
        regla for regla in por_patron
        if any(_contiene_palabra(texto_tokens, p) for p in regla['palabras'])
    ]
    if coincidentes:
        elegida, alternativa = _elegir_regla(coincidentes, monto)
        if elegida:
            cuenta = elegida.get('cuenta')
            centro_costo = elegida.get('centro_costo') or (
                alternativa.get('centro_costo') if alternativa else None)
            tercero_sugerido = elegida.get('tercero')
            origen = 'concepto'

    # 2. Reglas por tercero: completan lo que falte. Se busca por el tercero
    #    asignado por las palabras clave o, si no, por el detectado.
    cedula = tercero_sugerido or tercero_cedula or ''
    if cuenta is None or centro_costo is None:
        if cedula and cedula in por_tercero:
            elegida, alternativa = _elegir_regla(por_tercero[cedula], monto)
            if elegida:
                if cuenta is None:
                    cuenta = elegida.get('cuenta')
                    origen = origen or 'tercero'
                if centro_costo is None:
                    centro_costo = elegida.get('centro_costo') or (
                        alternativa.get('centro_costo') if alternativa else None)

    return cuenta, centro_costo, tercero_sugerido, origen
