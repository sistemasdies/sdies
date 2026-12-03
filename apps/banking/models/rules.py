from django.db import models

from apps.core.models.base import BaseModel


class ReglaClasificacion(BaseModel):
    """Regla para sugerir la cuenta contable de un movimiento bancario.

    Dos modalidades (al menos una debe estar presente):
      - `tercero`: cuenta por defecto para ese tercero.
      - `patron`:  keyword/concepto que, si aparece en la descripción del
                   movimiento, sugiere la cuenta (independiente del tercero).
    """
    tercero   = models.ForeignKey(
        'accounting.Tercero', null=True, blank=True,
        on_delete=models.CASCADE, to_field='cedula',
        related_name='reglas_bancarias')
    patron    = models.CharField(max_length=120, blank=True)
    cuenta    = models.ForeignKey(
        'accounting.Cuenta', on_delete=models.CASCADE,
        to_field='codigo', related_name='reglas_bancarias')
    prioridad = models.IntegerField(default=0)
    valor     = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True,
        help_text='Monto exacto (con signo) al que aplica la regla. '
                  'Vacío = aplica a cualquier monto.')
    centro_costo = models.ForeignKey(
        'accounting.CentroCosto', null=True, blank=True,
        on_delete=models.SET_NULL, to_field='codigo',
        related_name='reglas_bancarias',
        help_text='Centro de costo que se sugiere para los movimientos '
                  'que coincidan con esta regla.')

    class Meta:
        ordering            = ['-prioridad', 'patron', 'tercero']
        verbose_name        = 'Regla de clasificación bancaria'
        verbose_name_plural = 'Reglas de clasificación bancaria'

    def __str__(self):
        if self.tercero_id:
            return f"Tercero {self.tercero_id} -> {self.cuenta_id}"
        return f"'{self.patron}' -> {self.cuenta_id}"


class CuentaContraparte(BaseModel):
    """Asociación aprendida: número de cuenta bancaria de contraparte -> tercero.

    No es 100 % confiable: a veces un tercero usa la cuenta de un familiar o
    amigo, por lo que se usa solo como pista de emparejamiento.
    """
    tercero       = models.ForeignKey(
        'accounting.Tercero', on_delete=models.CASCADE,
        to_field='cedula', related_name='cuentas_contraparte')
    numero_cuenta = models.CharField(max_length=50)

    class Meta:
        unique_together     = ('numero_cuenta', 'tercero')
        ordering            = ['numero_cuenta']
        verbose_name        = 'Cuenta de contraparte'
        verbose_name_plural = 'Cuentas de contraparte'

    def __str__(self):
        return f"{self.numero_cuenta} -> {self.tercero_id}"
