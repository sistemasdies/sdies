from django_filters import rest_framework as django_filters
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.agenda.models import Evento, TipoEvento
from apps.agenda.serializers import EventoSerializer, TipoEventoSerializer
from apps.agenda.services import generar_fechas_recurrencia
from apps.audit.mixins import AuditMixin
from apps.core.permissions import ModulePermission
from apps.core.utils.pagination import StandardPagination
from apps.core.views import HardDeleteMixin
from apps.users.services.scopes import user_scope


class TipoEventoViewSet(AuditMixin, HardDeleteMixin, viewsets.ModelViewSet):
    """CRUD de los tipos de evento del calendario (tabla sencilla)."""

    serializer_class   = TipoEventoSerializer
    pagination_class   = StandardPagination
    module             = 'tipos_evento'
    permission_classes = [IsAuthenticated, ModulePermission]
    filter_backends    = [django_filters.DjangoFilterBackend]
    search_fields      = ['nombre']
    ordering_fields    = ['nombre']
    ordering           = ['nombre']
    queryset           = TipoEvento.objects.all()

    PERMISOS_ACCION = {
        'list':            'tipos_evento.acceder',
        'retrieve':        'tipos_evento.acceder',
        'create':          'tipos_evento.agregar',
        'update':          'tipos_evento.editar',
        'partial_update':  'tipos_evento.editar',
        'destroy':         'tipos_evento.borrar',
    }

    def get_permissions(self):
        self.required_permission = self.PERMISOS_ACCION.get(self.action)
        return [IsAuthenticated(), ModulePermission()]


class EventoFilter(django_filters.FilterSet):
    """Filtros del listado: rango de fechas + tipo, área y congregación."""

    desde = django_filters.DateFilter(field_name='fecha', lookup_expr='gte')
    hasta = django_filters.DateFilter(field_name='fecha', lookup_expr='lte')

    class Meta:
        model = Evento
        fields = ['tipo_evento', 'area', 'congregacion']


class EventoViewSet(AuditMixin, HardDeleteMixin, viewsets.ModelViewSet):
    """Eventos de la agenda.

    La lectura es global (todo el que accede ve todos los eventos). La escritura
    (adicionar/editar/mover/borrar) se restringe por alcance de congregación.
    """

    serializer_class   = EventoSerializer
    pagination_class   = StandardPagination
    module             = 'agenda'
    permission_classes = [IsAuthenticated, ModulePermission]
    filter_backends    = [django_filters.DjangoFilterBackend]
    filterset_class    = EventoFilter
    search_fields      = ['descripcion', 'comentarios']
    ordering_fields    = ['fecha', 'hora', 'tipo_evento__nombre']
    ordering           = ['fecha', 'hora']
    queryset           = Evento.objects.select_related(
                            'tipo_evento', 'area', 'congregacion')

    PERMISOS_ACCION = {
        'list':            'agenda.acceder',
        'retrieve':        'agenda.acceder',
        'rango':           'agenda.acceder',
        'create':          'agenda.agregar',
        'update':          'agenda.editar',
        'partial_update':  'agenda.editar',
        'destroy':         'agenda.borrar',
        'mover':           'agenda.cambiar_fecha',
        'duplicar':        'agenda.agregar',
    }

    def get_permissions(self):
        self.required_permission = self.PERMISOS_ACCION.get(self.action)
        return [IsAuthenticated(), ModulePermission()]

    def _permite_congregacion(self, codigo):
        """¿El usuario puede escribir sobre eventos de esta congregación?"""
        permitidas = user_scope(self.request.user)['congregaciones']
        return permitidas is None or codigo in permitidas

    def _crear_ocurrencias(self, evento, recurrencia):
        """Crea los eventos repetidos (independientes) según el patrón."""
        if not isinstance(recurrencia, dict):
            return 0
        fechas = generar_fechas_recurrencia(evento.fecha, recurrencia)
        if not fechas:
            return 0
        Evento.objects.bulk_create([
            Evento(
                fecha=f, hora=evento.hora,
                tipo_evento=evento.tipo_evento,
                area=evento.area,
                congregacion=evento.congregacion,
                descripcion=evento.descripcion,
                comentarios=evento.comentarios,
                created_by=self.request.user, updated_by=self.request.user,
            ) for f in fechas
        ])
        return len(fechas)

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        data = serializer.data
        data['recurrencia_creadas'] = self._crear_ocurrencias(
            serializer.instance, request.data.get('recurrencia'))
        return Response(data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        data = serializer.data
        data['recurrencia_creadas'] = self._crear_ocurrencias(
            serializer.instance, request.data.get('recurrencia'))
        return Response(data)

    @action(detail=False, methods=['get'], url_path='rango')
    def rango(self, request):
        """Devuelve todos los eventos de un rango de fechas (sin paginar).

        Parámetros: ``desde``, ``hasta`` (AAAA-MM-DD) y filtros opcionales
        ``tipo_evento``, ``area``, ``congregacion``.
        """
        qs = self.get_queryset()
        p = request.query_params
        if p.get('desde'):
            qs = qs.filter(fecha__gte=p.get('desde'))
        if p.get('hasta'):
            qs = qs.filter(fecha__lte=p.get('hasta'))
        if p.get('tipo_evento'):
            qs = qs.filter(tipo_evento_id=p.get('tipo_evento'))
        if p.get('area'):
            qs = qs.filter(area_id=p.get('area'))
        if p.get('congregacion'):
            qs = qs.filter(congregacion_id=p.get('congregacion'))
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=True, methods=['post'], url_path='mover')
    def mover(self, request, pk=None):
        """Cambia la fecha (y opcionalmente la hora) de un evento.

        Exige el permiso ``agenda.cambiar_fecha`` y respeta el alcance por
        congregación.
        """
        evento = self.get_object()
        if not self._permite_congregacion(evento.congregacion_id):
            return Response(
                {'detail': 'No tiene permiso para esta congregación.'},
                status=status.HTTP_403_FORBIDDEN)

        data = request.data or {}
        if not data.get('fecha'):
            return Response({'detail': 'Indique la nueva fecha.'},
                            status=status.HTTP_400_BAD_REQUEST)
        try:
            evento.fecha = serializers.DateField().run_validation(data.get('fecha'))
            if data.get('hora'):
                evento.hora = serializers.TimeField().run_validation(data.get('hora'))
        except serializers.ValidationError as e:
            return Response(e.detail, status=status.HTTP_400_BAD_REQUEST)

        evento.updated_by = request.user
        evento.save()
        return Response(self.get_serializer(evento).data)

    @action(detail=True, methods=['post'], url_path='duplicar')
    def duplicar(self, request, pk=None):
        """Crea copias independientes del evento en una o varias fechas."""
        evento = self.get_object()
        if not self._permite_congregacion(evento.congregacion_id):
            return Response(
                {'detail': 'No tiene permiso para esta congregación.'},
                status=status.HTTP_403_FORBIDDEN)

        fechas = request.data.get('fechas')
        if not isinstance(fechas, list) or not fechas:
            return Response({'detail': 'Indique al menos una fecha.'},
                            status=status.HTTP_400_BAD_REQUEST)

        validas = []
        for f in fechas:
            try:
                validas.append(serializers.DateField().run_validation(f))
            except serializers.ValidationError:
                continue
        if not validas:
            return Response({'detail': 'Fechas inválidas.'},
                            status=status.HTTP_400_BAD_REQUEST)

        Evento.objects.bulk_create([
            Evento(
                fecha=f, hora=evento.hora,
                tipo_evento=evento.tipo_evento,
                area=evento.area,
                congregacion=evento.congregacion,
                descripcion=evento.descripcion,
                comentarios=evento.comentarios,
                created_by=request.user, updated_by=request.user,
            ) for f in validas
        ])
        return Response({'creados': len(validas)})

    def destroy(self, request, *args, **kwargs):
        evento = self.get_object()
        if not self._permite_congregacion(evento.congregacion_id):
            return Response(
                {'detail': 'No tiene permiso para esta congregación.'},
                status=status.HTTP_403_FORBIDDEN)
        return super().destroy(request, *args, **kwargs)
