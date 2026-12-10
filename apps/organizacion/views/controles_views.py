from rest_framework import generics
from rest_framework.parsers import JSONParser
from rest_framework.permissions import IsAuthenticated, SAFE_METHODS

from apps.core.permissions import ModulePermission
from apps.organizacion.models import ControlesGenerales
from apps.organizacion.serializers.controles import ControlesGeneralesSerializer


class ControlesGeneralesView(generics.RetrieveUpdateAPIView):
    """Registro único de controles generales de configuración.

    GET → devuelve los controles (crea el registro la primera vez). Disponible
    para cualquier usuario autenticado (los usa la app, p. ej. el formulario de
    terceros). PUT/PATCH → actualiza; exige el permiso ``controles.editar``.
    """
    serializer_class   = ControlesGeneralesSerializer
    module             = 'controles'
    permission_classes = [IsAuthenticated, ModulePermission]
    parser_classes     = [JSONParser]

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            return [IsAuthenticated()]
        return super().get_permissions()

    def get_object(self):
        return ControlesGenerales.get_solo()

    def perform_update(self, serializer):
        serializer.save(updated_by=self.request.user)
