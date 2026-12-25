from django.contrib import admin

from apps.agenda.models import Evento, TipoEvento


@admin.register(TipoEvento)
class TipoEventoAdmin(admin.ModelAdmin):
    list_display = ['nombre', 'color', 'icono']
    search_fields = ['nombre']


@admin.register(Evento)
class EventoAdmin(admin.ModelAdmin):
    list_display = ['fecha', 'hora', 'tipo_evento', 'area', 'congregacion', 'descripcion', 'SwBloqueado']
    list_filter = ['tipo_evento', 'area', 'congregacion', 'SwBloqueado']
    search_fields = ['descripcion', 'comentarios']
