from django.db import models

from apps.core.models.base import BaseModel


class BorradorImportacion(BaseModel):
    """Borrador de la importación de un extracto bancario.

    Se identifica por ``(cuenta contable del banco, periodo AAAA-MM)``. Mientras
    el usuario gestiona los movimientos cada acción se guarda en ``datos`` para
    poder reanudar el trabajo desde otro equipo.
    """

    class Estado(models.TextChoices):
        BORRADOR = 'B', 'Borrador'
        EN_CURSO = 'C', 'En curso'
        IMPORTADO = 'I', 'Importado'

    cuenta_banco = models.ForeignKey(
        'accounting.Cuenta', on_delete=models.PROTECT, to_field='codigo',
        related_name='borradores_importacion',
        verbose_name='Cuenta contable del banco')
    periodo = models.CharField(max_length=7, verbose_name='Periodo (AAAA-MM)')
    datos = models.JSONField(default=dict)
    estado = models.CharField(
        max_length=1, choices=Estado.choices, default=Estado.BORRADOR)
    en_curso_por = models.ForeignKey(
        'users.User', null=True, blank=True, on_delete=models.SET_NULL,
        related_name='borradores_importacion_en_curso')
    inicio_bloqueo = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'banking_borrador_importacion'
        ordering = ['-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['cuenta_banco', 'periodo'],
                condition=models.Q(estado__in=['B', 'C']),
                name='uniq_borrador_activo_cuenta_periodo'),
        ]
        verbose_name = 'Borrador de importación bancaria'
        verbose_name_plural = 'Borradores de importación bancaria'

    def __str__(self):
        return f'{self.cuenta_banco_id} {self.periodo} ({self.get_estado_display()})'
