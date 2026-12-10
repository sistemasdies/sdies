import uuid

from django.db import models

from apps.core.models.base import BaseModel

# PK fija: registro único (singleton) de controles generales.
CONTROLES_ID = uuid.UUID('22222222-2222-2222-2222-222222222222')


class ControlesGenerales(BaseModel):
    """Controles generales de configuración (registro único).

    Parámetros globales que condicionan el comportamiento de la aplicación.
    Se accede siempre con ``ControlesGenerales.get_solo()``.
    """

    id = models.UUIDField(primary_key=True, default=CONTROLES_ID, editable=False)

    codigo_tercero_editable = models.BooleanField(
        default=False, verbose_name='Código de tercero editable',
        help_text='Si está desactivado, al crear un tercero el código se genera '
                  'automáticamente y no se puede escribir a mano (evita huecos '
                  'en el consecutivo).')

    class Meta:
        verbose_name = 'Controles generales'
        verbose_name_plural = 'Controles generales'
        ordering = ['created_at']

    def __str__(self):
        return 'Controles generales'

    @classmethod
    def get_solo(cls):
        obj, _ = cls.all_objects.get_or_create(pk=CONTROLES_ID)
        return obj
