from django.urls import path, include
from rest_framework.routers import DefaultRouter

from apps.accounting.views.idiomas_views import IdiomaViewSet

router = DefaultRouter()
router.register(r'', IdiomaViewSet, basename='idioma')

urlpatterns = [path('', include(router.urls))]
