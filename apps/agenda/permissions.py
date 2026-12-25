"""Reglas de bloqueo de eventos de la agenda."""
from apps.users.services.role_context import es_administrador, tiene_permiso_efectivo


def puede_cambiar_bloqueo(user):
    """Solo edición de agenda o rol Administrador puede activar/desactivar el bloqueo."""
    return bool(user) and (
        tiene_permiso_efectivo(user, 'agenda.editar') or es_administrador(user))


def solo_toggle_bloqueo(data):
    """¿El payload se limita a cambiar el estado de bloqueo?"""
    return bool(data) and set(data.keys()) <= {'SwBloqueado'}
