from django_filters import rest_framework as django_filters
from django_filters.filters import BaseInFilter
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.agenda.models import Evento, TipoEvento
from apps.agenda.permissions import puede_cambiar_bloqueo, solo_toggle_bloqueo
from apps.agenda.serializers import EventoSerializer, TipoEventoSerializer
from apps.agenda.services import generar_fechas_recurrencia
from apps.audit.mixins import AuditMixin
from apps.core.permissions import ModulePermission
from apps.core.utils.pagination import StandardPagination
from apps.core.views import HardDeleteMixin
from apps.users.services.role_context import es_administrador
from apps.users.services.scopes import user_scope


def _multi(p, key):
    """Extrae una lista de valores de un parámetro (lista, repetido o separado por coma)."""
    vals = []
    getlist = getattr(p, 'getlist', None)
    if callable(getlist):
        raw = getlist(key)
    else:
        v = p.get(key)
        raw = v if isinstance(v, (list, tuple)) else ([v] if v not in (None, '') else [])
    for item in raw:
        if isinstance(item, str):
            vals.extend(x.strip() for x in item.split(',') if x.strip())
        elif item is not None:
            vals.append(item)
    return vals


def _aplicar_filtros(qs, p):
    """Aplica tipo_evento, área, congregación (multi) y descripción al queryset."""
    tipos = _multi(p, 'tipo_evento')
    if tipos:
        qs = qs.filter(tipo_evento_id__in=tipos)
    areas = _multi(p, 'area')
    if areas:
        qs = qs.filter(area_id__in=areas)
    congs = _multi(p, 'congregacion')
    if congs:
        qs = qs.filter(congregacion_id__in=congs)
    if p.get('descripcion'):
        qs = qs.filter(descripcion__icontains=p.get('descripcion'))
    return qs


class CharInFilter(BaseInFilter, django_filters.CharFilter):
    pass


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
    """Filtros del listado: rango de fechas + tipo, área y congregación (multi)."""

    desde = django_filters.DateFilter(field_name='fecha', lookup_expr='gte')
    hasta = django_filters.DateFilter(field_name='fecha', lookup_expr='lte')
    tipo_evento = CharInFilter(field_name='tipo_evento_id', lookup_expr='in')
    area = CharInFilter(field_name='area_id', lookup_expr='in')
    congregacion = CharInFilter(field_name='congregacion_id', lookup_expr='in')

    class Meta:
        model = Evento
        fields = []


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
        'recolorear':      'agenda.editar',
        'create':          'agenda.agregar',
        'update':          'agenda.editar',
        'partial_update':  'agenda.editar',
        'destroy':         'agenda.borrar',
        'mover':           'agenda.cambiar_fecha',
        'duplicar':        'agenda.agregar',
        'bloquear_masivo': 'agenda.editar',
    }

    def get_permissions(self):
        self.required_permission = self.PERMISOS_ACCION.get(self.action)
        # El bloqueo (individual o masivo) lo pueden hacer edición de agenda y
        # el rol Administrador, incluso si está asumiendo otro rol.
        if self.action == 'bloquear_masivo' and puede_cambiar_bloqueo(self.request.user):
            return [IsAuthenticated()]
        if (self.action in ('update', 'partial_update')
                and solo_toggle_bloqueo(getattr(self.request, 'data', None) or {})
                and es_administrador(self.request.user)):
            return [IsAuthenticated()]
        return [IsAuthenticated(), ModulePermission()]

    def _permite_congregacion(self, codigo):
        """¿El usuario puede escribir sobre eventos de esta congregación?"""
        permitidas = user_scope(self.request.user)['congregaciones']
        return permitidas is None or codigo in permitidas

    @staticmethod
    def _verificar_desbloqueado(evento):
        if evento.SwBloqueado:
            raise PermissionDenied(
                'Este evento está bloqueado; desbloquéelo antes de modificarlo.')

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
                color=evento.color,
                SwBloqueado=evento.SwBloqueado,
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
        ``tipo_evento``, ``area``, ``congregacion`` (uno o varios, repetidos
        o separados por coma) y ``descripcion``.
        """
        qs = self.get_queryset()
        p = request.query_params
        if p.get('desde'):
            qs = qs.filter(fecha__gte=p.get('desde'))
        if p.get('hasta'):
            qs = qs.filter(fecha__lte=p.get('hasta'))
        qs = _aplicar_filtros(qs, p)
        return Response(self.get_serializer(qs, many=True).data)

    @action(detail=False, methods=['post'], url_path='recolorear')
    def recolorear(self, request):
        """Repinta en grupo el ``color`` de los eventos que cumplen los filtros.

        Recibe en el cuerpo los filtros (``tipo_evento``, ``area``,
        ``congregacion`` como listas o CSV, y ``descripcion``) y ``color``.
        Con ``solo_contar=true`` devuelve el total sin modificar nada.
        """
        data = request.data or {}
        qs = _aplicar_filtros(self.get_queryset(), data)

        filtro_activo = any(_multi(data, k) for k in ('tipo_evento', 'area', 'congregacion')) \
            or bool((data.get('descripcion') or '').strip())
        if not filtro_activo:
            return Response({'detail': 'Indique al menos un filtro para repintar.'},
                            status=status.HTTP_400_BAD_REQUEST)

        # Respetar el alcance de congregaciones editables del usuario y no
        # repintar eventos bloqueados.
        permitidas = user_scope(request.user)['congregaciones']
        if permitidas is not None:
            qs = qs.filter(congregacion_id__in=permitidas)
        qs = qs.filter(SwBloqueado=False)

        if data.get('solo_contar'):
            return Response({'total': qs.count()})

        color = (data.get('color') or '').strip()
        if not color or not color.startswith('#') or len(color) not in (4, 7):
            return Response({'detail': 'Indique un color hexadecimal válido.'},
                            status=status.HTTP_400_BAD_REQUEST)

        actualizados = qs.update(color=color, updated_by=request.user, updated_at=timezone.now())
        return Response({'actualizados': actualizados})

    @action(detail=False, methods=['post'], url_path='bloquear-masivo')
    def bloquear_masivo(self, request):
        """Bloquea o desbloquea en grupo los eventos que cumplen los filtros.

        Recibe los mismos filtros que ``recolorear`` y ``SwBloqueado``
        (true/false). Con ``solo_contar=true`` devuelve el total sin modificar.
        """
        data = request.data or {}
        qs = _aplicar_filtros(self.get_queryset(), data)

        filtro_activo = any(_multi(data, k) for k in ('tipo_evento', 'area', 'congregacion')) \
            or bool((data.get('descripcion') or '').strip())
        if not filtro_activo:
            return Response({'detail': 'Indique al menos un filtro para bloquear o desbloquear.'},
                            status=status.HTTP_400_BAD_REQUEST)

        # Respetar el alcance de congregaciones del usuario.
        permitidas = user_scope(request.user)['congregaciones']
        if permitidas is not None:
            qs = qs.filter(congregacion_id__in=permitidas)

        if data.get('solo_contar'):
            return Response({'total': qs.count()})

        if not isinstance(data.get('SwBloqueado'), bool):
            return Response({'detail': 'Indique SwBloqueado (true o false).'},
                            status=status.HTTP_400_BAD_REQUEST)

        actualizados = qs.update(
            SwBloqueado=data['SwBloqueado'],
            updated_by=request.user, updated_at=timezone.now())
        return Response({'actualizados': actualizados})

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
        self._verificar_desbloqueado(evento)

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
        self._verificar_desbloqueado(evento)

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
                color=evento.color,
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
        self._verificar_desbloqueado(evento)
        return super().destroy(request, *args, **kwargs)
