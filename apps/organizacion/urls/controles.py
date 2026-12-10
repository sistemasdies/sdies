from django.urls import path

from apps.organizacion.views.controles_views import ControlesGeneralesView

urlpatterns = [
    path('', ControlesGeneralesView.as_view(), name='controles-generales'),
]
