from django.db import IntegrityError
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounting.models import Idioma
from apps.accounting.serializers.idiomas import IdiomaSerializer
from apps.accounting.services.idiomas_service import (
    IDIOMA_BASE,
    activar_idioma,
    crear_idioma,
)
from apps.core.permissions import ModulePermission


class IdiomaViewSet(viewsets.ModelViewSet):
    """CRUD de idiomas y activación del idioma global.

    Cada acción exige un permiso concreto del módulo `idiomas`:
    listar/acceder, agregar, editar, borrar. La activación exige `editar`.
    """

    serializer_class   = IdiomaSerializer
    module             = 'idiomas'
    permission_classes = [IsAuthenticated, ModulePermission]
    pagination_class   = None
    lookup_field       = 'CodIdioma'
    queryset           = Idioma.objects.all()

    PERMISOS_ACCION = {
        'list':            'idiomas.acceder',
        'retrieve':        'idiomas.acceder',
        'create':          'idiomas.agregar',
        'update':          'idiomas.editar',
        'partial_update':  'idiomas.editar',
        'destroy':         'idiomas.borrar',
        'activar':         'idiomas.editar',
    }

    def get_permissions(self):
        self.required_permission = self.PERMISOS_ACCION.get(self.action)
        return [IsAuthenticated(), ModulePermission()]

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            idioma = crear_idioma(
                serializer.validated_data['CodIdioma'],
                serializer.validated_data['Idioma'],
            )
        except IntegrityError:
            return Response(
                {'detail': 'Ya existe un idioma con ese código.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(IdiomaSerializer(idioma).data,
                        status=status.HTTP_201_CREATED)

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance.CodIdioma == IDIOMA_BASE:
            return Response(
                {'detail': f'No se puede eliminar el idioma base ({IDIOMA_BASE}).'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if instance.activo:
            return Response(
                {'detail': 'No se puede eliminar el idioma activo. '
                           'Active otro idioma primero.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        instance.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=['post'])
    def activar(self, request, CodIdioma=None):
        idioma = activar_idioma(CodIdioma)
        return Response(IdiomaSerializer(idioma).data)
