from django.db import models


class Idioma(models.Model):
    """Catálogo de idiomas disponibles para las descripciones de cuentas.

    Solo un idioma puede estar activo a la vez (`activo=True`); el idioma
    activo determina el contenido actual de `Cuenta.descripcion`.
    """

    CodIdioma = models.CharField(max_length=3, primary_key=True)
    Idioma    = models.CharField(max_length=20)
    activo    = models.BooleanField(default=False)

    class Meta:
        db_table = 'accounting_idiomas'
        ordering = ['CodIdioma']
        verbose_name = 'Idioma'
        verbose_name_plural = 'Idiomas'

    def __str__(self):
        return f'{self.CodIdioma} - {self.Idioma}'

    def save(self, *args, **kwargs):
        self.CodIdioma = (self.CodIdioma or '').strip().upper()
        self.Idioma    = (self.Idioma or '').strip()
        super().save(*args, **kwargs)


class CuentaEnIdioma(models.Model):
    """Traducción de la descripción de una cuenta para un idioma concreto."""

    idioma = models.ForeignKey(
        Idioma, to_field='CodIdioma', db_column='CodIdioma',
        on_delete=models.CASCADE, related_name='cuentas')
    cuenta = models.ForeignKey(
        'Cuenta', to_field='codigo', db_column='Cuenta',
        on_delete=models.CASCADE, related_name='traducciones')
    descripcion = models.CharField(max_length=200, db_column='Descripcion')

    class Meta:
        db_table = 'accounting_cuentas_en_idiomas'
        unique_together = [('idioma', 'cuenta')]
        verbose_name = 'Cuenta en idioma'
        verbose_name_plural = 'Cuentas en idiomas'

    def __str__(self):
        return f'{self.cuenta_id} [{self.idioma_id}] - {self.descripcion}'
