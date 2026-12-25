from django.db import models

from apps.core.models.base import BaseModel


class TipoEvento(BaseModel):
    """Tipos de evento del calendario: culto, oración, vigilia, campamento, etc."""

    nombre = models.CharField('Nombre', max_length=30, unique=True)
    color  = models.CharField('Color', max_length=7, default='#0d6efd',
                              help_text='Color hexadecimal, ej. #0d6efd')
    icono  = models.CharField('Ícono', max_length=40, blank=True,
                              help_text='Clase de Bootstrap Icons, ej. bi-people')

    class Meta:
        db_table = 'agenda_tipoevento'
        ordering = ['nombre']
        verbose_name = 'Tipo de evento'
        verbose_name_plural = 'Tipos de evento'

    def __str__(self):
        return self.nombre


class Evento(BaseModel):
    """Evento de la agenda: fecha, hora, tipo, área de trabajo y congregación."""

    fecha = models.DateField(db_index=True, verbose_name='Fecha')
    hora  = models.TimeField(verbose_name='Hora')
    tipo_evento = models.ForeignKey(
        TipoEvento, on_delete=models.PROTECT, related_name='eventos',
        verbose_name='Tipo de evento')
    area = models.ForeignKey(
        'membresia.AreaTrabajo', on_delete=models.PROTECT,
        to_field='codigo_area', db_column='codigo_area',
        related_name='eventos_agenda', verbose_name='Área de trabajo')
    congregacion = models.ForeignKey(
        'congregacion.Congregacion', on_delete=models.PROTECT,
        to_field='codigo', db_column='congregacion',
        related_name='eventos_agenda', verbose_name='Congregación')
    descripcion = models.CharField('Descripción', max_length=50)
    comentarios = models.TextField('Comentarios', blank=True)
    color = models.CharField('Color', max_length=7, default='#0d6efd',
                             help_text='Color hexadecimal, ej. #0d6efd')
    SwBloqueado = models.BooleanField('Bloqueado', default=False)

    class Meta:
        db_table = 'agenda_evento'
        ordering = ['fecha', 'hora']
        verbose_name = 'Evento'
        verbose_name_plural = 'Eventos'

    def __str__(self):
        return f'{self.fecha} {self.hora} — {self.descripcion}'
