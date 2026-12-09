from django.urls import path, include
from rest_framework.routers import DefaultRouter
from apps.banking.views.views import (
    CuentaBancariaViewSet, TransaccionBancariaViewSet, ConciliacionBancariaViewSet,
    ReglaClasificacionViewSet, CuentaContraparteViewSet, AnalizarExtractoView,
)
from apps.banking.views.drafts import BorradorImportacionViewSet
router = DefaultRouter()
router.register(r'cuentas',             CuentaBancariaViewSet,      basename='cuenta-bancaria')
router.register(r'transacciones',       TransaccionBancariaViewSet, basename='transaccion')
router.register(r'conciliaciones',      ConciliacionBancariaViewSet, basename='conciliacion')
router.register(r'reglas',              ReglaClasificacionViewSet,  basename='regla-clasificacion')
router.register(r'cuentas-contraparte', CuentaContraparteViewSet,   basename='cuenta-contraparte')
router.register(r'borradores',          BorradorImportacionViewSet, basename='borrador-importacion')
urlpatterns = [
    path('importar/analizar/', AnalizarExtractoView.as_view(), name='analizar-extracto'),
    path('', include(router.urls)),
]
