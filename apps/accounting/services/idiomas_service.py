"""Servicios para el manejo de idiomas de las cuentas contables.

Reglas principales:

* `Cuenta.descripcion` contiene siempre la descripción en el idioma activo.
* `CuentaEnIdioma` guarda las traducciones de cada cuenta por idioma.
* Al activar un idioma se reescribe `Cuenta.descripcion` en bloque
  (`bulk_update`, nunca `Cuenta.save()`) para no disparar la sincronización
  y sobrescribir traducciones.
* Al editar una cuenta se sincroniza únicamente la traducción del idioma
  activo.
"""
from django.db import transaction

from apps.accounting.models import Cuenta, CuentaEnIdioma, Idioma

IDIOMA_BASE = 'ES'
NOMBRE_BASE = 'Español'
BATCH_SIZE  = 1000


def idioma_activo():
    """Devuelve el idioma activo o None si todavía no hay ninguno."""
    return Idioma.objects.filter(activo=True).first()


def _mapa_traducciones(idioma):
    return dict(
        CuentaEnIdioma.objects.filter(idioma=idioma)
        .values_list('cuenta_id', 'descripcion')
    )


def asegurar_idioma_base():
    """Garantiza que exista el idioma base (ES) y sus traducciones.

    Solo crea las filas que falten; no sobrescribe traducciones existentes
    (el idioma activo podría no ser español).
    """
    base, _ = Idioma.objects.get_or_create(
        CodIdioma=IDIOMA_BASE,
        defaults={
            'Idioma': NOMBRE_BASE,
            'activo': not Idioma.objects.filter(activo=True).exists(),
        },
    )

    existentes = set(
        CuentaEnIdioma.objects.filter(idioma=base).values_list('cuenta_id', flat=True)
    )
    nuevas = [
        CuentaEnIdioma(idioma=base, cuenta_id=codigo, descripcion=descripcion)
        for codigo, descripcion in Cuenta.objects.values_list('codigo', 'descripcion')
        if codigo not in existentes
    ]
    if nuevas:
        CuentaEnIdioma.objects.bulk_create(nuevas, batch_size=BATCH_SIZE)
    return base


@transaction.atomic
def crear_idioma(CodIdioma, Idioma_nombre):
    """Crea un idioma y siembra sus traducciones copiando el idioma base."""
    codigo = (CodIdioma or '').strip().upper()
    nombre = (Idioma_nombre or '').strip()

    idioma = Idioma.objects.create(CodIdioma=codigo, Idioma=nombre)

    base = Idioma.objects.filter(CodIdioma=IDIOMA_BASE).first()
    base_map = _mapa_traducciones(base) if base else {}

    filas = [
        CuentaEnIdioma(
            idioma=idioma,
            cuenta_id=codigo_cuenta,
            descripcion=base_map.get(codigo_cuenta, descripcion),
        )
        for codigo_cuenta, descripcion in Cuenta.objects.values_list('codigo', 'descripcion')
    ]
    if filas:
        CuentaEnIdioma.objects.bulk_create(filas, batch_size=BATCH_SIZE)
    return idioma


@transaction.atomic
def activar_idioma(codigo):
    """Cambia el idioma activo y reemplaza `Cuenta.descripcion` en bloque."""
    destino = Idioma.objects.select_for_update().get(pk=codigo)
    if destino.activo:
        return destino

    base = Idioma.objects.filter(CodIdioma=IDIOMA_BASE).first()
    if base is not None and base.pk == destino.pk:
        base = None

    # 1. Rellenar traducciones faltantes del idioma destino. Se usa el idioma
    #    base como respaldo y, si tampoco existe, la descripción actual.
    existentes = set(
        CuentaEnIdioma.objects.filter(idioma=destino)
        .values_list('cuenta_id', flat=True)
    )
    base_map = _mapa_traducciones(base) if base else {}
    nuevas = [
        CuentaEnIdioma(
            idioma=destino,
            cuenta_id=codigo_cuenta,
            descripcion=base_map.get(codigo_cuenta, descripcion),
        )
        for codigo_cuenta, descripcion in Cuenta.objects.values_list('codigo', 'descripcion')
        if codigo_cuenta not in existentes
    ]
    if nuevas:
        CuentaEnIdioma.objects.bulk_create(
            nuevas, ignore_conflicts=True, batch_size=BATCH_SIZE)

    # 2. Reemplazar las descripciones de Cuentas con las del idioma destino.
    destino_map = _mapa_traducciones(destino)
    cuentas = list(Cuenta.objects.all())
    for cuenta in cuentas:
        traduccion = destino_map.get(cuenta.codigo)
        if traduccion is not None:
            cuenta.descripcion = traduccion
    if cuentas:
        Cuenta.objects.bulk_update(cuentas, ['descripcion'], batch_size=BATCH_SIZE)

    # 3. Marcar el idioma como el único activo.
    Idioma.objects.exclude(pk=destino.pk).update(activo=False)
    Idioma.objects.filter(pk=destino.pk).update(activo=True)
    destino.activo = True
    return destino


def sincronizar_traduccion(cuenta, idioma=None):
    """Actualiza la traducción de una cuenta en el idioma activo."""
    idioma = idioma or idioma_activo()
    if idioma is None:
        return None
    traduccion, _ = CuentaEnIdioma.objects.update_or_create(
        idioma=idioma,
        cuenta=cuenta,
        defaults={'descripcion': cuenta.descripcion},
    )
    return traduccion
