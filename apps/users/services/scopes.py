"""Alcance de datos permitidos por rol.

Semántica: si el rol NO tiene nada seleccionado en una categoría, se considera
que tiene acceso a TODOS los ítems de esa categoría (None). Si tiene selección,
solo los códigos seleccionados (y, para cuentas, sus descendientes) son válidos.
"""
from apps.users.services.role_context import (
    es_superusuario_efectivo,
    rol_efectivo,
)


def user_scope(user):
    """Devuelve los códigos permitidos según el rol efectivo de `user`.

    Retorna un dict con las claves 'centros_costo', 'cuentas', 'comprobantes' y 'congregaciones'.
    Valor None = sin restricción (todos).
    """
    if not user:
        return {'centros_costo': None, 'cuentas': None, 'comprobantes': None, 'congregaciones': None}

    role = rol_efectivo(user)
    if role is None:
        if user.is_superuser or not getattr(user, 'role', None):
            return {'centros_costo': None, 'cuentas': None, 'comprobantes': None, 'congregaciones': None}
        role = user.role

    return {
        'centros_costo': _codigos_o_none(role.centros_costo),
        'comprobantes':  _codigos_o_none(role.comprobantes),
        'cuentas':       _cuentas_con_hijas(role),
        'congregaciones': _codigos_o_none(role.congregaciones),
    }


def linea_permitida(scope, cod_comprob=None, cuenta=None, centro_costo=None):
    """Indica si los códigos de una línea cumplen el alcance del rol.

    Se usa para decidir si un renglón es editable. Un valor None en el scope
    significa "sin restricción" en esa categoría.
    """
    if scope.get('comprobantes') is not None and cod_comprob not in scope['comprobantes']:
        return False
    if scope.get('cuentas') is not None and cuenta not in scope['cuentas']:
        return False
    if scope.get('centros_costo') is not None and centro_costo not in scope['centros_costo']:
        return False
    return True


def scope_para_informes(user):
    """Alcance para reportes: solo el centro de costo decide la visibilidad.

    En los informes se listan los renglones cuyo centro de costo está permitido,
    aunque la cuenta o el comprobante no lo estén. Si el rol no restringe
    centros de costo, no se aplica ningún filtro de alcance.
    """
    scope = user_scope(user)
    return {
        **scope,
        'cuentas': None,
        'comprobantes': None,
    }


def fecha_cierre_usuario(user):
    """Fecha de cierre contable del usuario (None si no tiene restricción).

    Los superusuarios no tienen restricción de fecha de cierre, salvo que estén
    asumiendo un rol.
    """
    if not user or es_superusuario_efectivo(user):
        return None
    return getattr(user, 'fecha_cierre', None)


def validar_fecha_cierre(user, fecha, accion='adicionar movimientos'):
    """Valida que `fecha` respete la fecha de cierre del usuario.

    Regla: no se permite trabajar (crear/modificar/eliminar) movimientos
    contables 'MoviCont' con fecha igual o anterior a la fecha de cierre.
    Devuelve un mensaje de error o None si está permitido.
    """
    cierre = fecha_cierre_usuario(user)
    if cierre is None or fecha is None:
        return None
    if fecha <= cierre:
        return (f"No puede {accion} con fecha igual o anterior a {cierre.isoformat()} "
                f"(fecha de cierre de su usuario).")
    return None


def _codigos_o_none(manager):
    codigos = set(manager.values_list('codigo', flat=True))
    return codigos if codigos else None


def _cuentas_con_hijas(role):
    """Cuentas seleccionadas más todas sus hijas (jerarquía por prefijo)."""
    from apps.accounting.models import Cuenta
    seleccion = set(role.cuentas.values_list('codigo', flat=True))
    if not seleccion:
        return None
    permitidas = set()
    for codigo in seleccion:
        permitidas.add(codigo)
        permitidas.update(
            Cuenta.objects.filter(deleted=False, codigo__startswith=codigo)
                          .values_list('codigo', flat=True))
    return permitidas