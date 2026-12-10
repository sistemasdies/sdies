from django.urls import include, path
from rest_framework.routers import DefaultRouter

from apps.agenda.views import EventoViewSet, TipoEventoViewSet

router = DefaultRouter()
router.register(r'tipos-evento', TipoEventoViewSet, basename='tipo-evento')
router.register(r'eventos', EventoViewSet, basename='evento')

urlpatterns = [path('', include(router.urls))]
