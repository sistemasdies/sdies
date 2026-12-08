from django.urls import path
from apps.accounting.views.correccion_datos_views import (
    PreviewView, AplicarView, EliminarView, BorradoDuroView,
)

urlpatterns = [
    path('preview/', PreviewView.as_view(), name='correccion-datos-preview'),
    path('aplicar/', AplicarView.as_view(), name='correccion-datos-aplicar'),
    path('eliminar/', EliminarView.as_view(), name='correccion-datos-eliminar'),
    path('borrado-duro/', BorradoDuroView.as_view(), name='correccion-datos-borrado-duro'),
]