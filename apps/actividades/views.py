from rest_framework import viewsets, filters, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.parsers import MultiPartParser, FormParser
from django_filters.rest_framework import DjangoFilterBackend
from django_filters.filters import BaseInFilter
from django_filters import rest_framework as django_filters
from django.db.models import F, Q

from apps.actividades.models import Acontecimiento, FotoAcontecimiento, Asistencia, Visitacion
from apps.actividades.serializers import (
    AcontecimientoSerializer, FotoAcontecimientoSerializer, AsistenciaSerializer, VisitacionSerializer,
    MembresiaSelectorSerializer,
)
from apps.membresia.models import Membresia
from apps.core.utils.pagination import StandardPagination
from apps.core.views import HardDeleteMixin
from apps.core.services import cloudinary_service
from apps.core.utils.exceptions import ServiceNotConfigured
from apps.audit.mixins import AuditMixin
from apps.users.services.scopes import user_scope


class AcontecimientoViewSet(AuditMixin, HardDeleteMixin, viewsets.ModelViewSet):
    pagination_class = StandardPagination
    serializer_class = AcontecimientoSerializer
    module = 'acontecimientos'
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ['congregacion', 'fecha']
    search_fields = ['titulo', 'comentarios', 'congregacion__codigo', 'congregacion__nombre']
    ordering_fields = ['fecha', 'congregacion', 'item']
    ordering = ['-fecha', 'congregacion', 'item']
    queryset = Acontecimiento.objects.all().select_related('congregacion').prefetch_related('fotos')

    def get_queryset(self):
        qs = super().get_queryset()
        scope = user_scope(self.request.user)
        if scope['congregaciones'] is not None:
            qs = qs.filter(congregacion__codigo__in=scope['congregaciones'])
        return qs

    def perform_create(self, serializer):
        serializer.save()
        self._log('create', serializer.instance, before=None, after=self._snapshot(serializer.instance))

    def perform_update(self, serializer):
        before = self._snapshot(serializer.instance)
        serializer.save()
        self._log('update', serializer.instance, before=before, after=self._snapshot(serializer.instance))

    def perform_destroy(self, instance):
        fotos = list(instance.fotos.values_list('public_id', flat=True))
        for public_id in fotos:
            if public_id:
                try:
                    cloudinary_service.eliminar_foto(public_id)
                except Exception:
                    pass
        instance.delete()

    def _nombre_foto(self, acontecimiento, numero):
        return f"{acontecimiento.congregacion_id}_{acontecimiento.item:04d}_{numero:02d}"

    @action(detail=True, methods=['post'], url_path='fotos',
            parser_classes=[MultiPartParser, FormParser])
    def subir_fotos(self, request, pk=None):
        acontecimiento = self.get_object()
        archivos = request.FILES.getlist('imagen')
        if not archivos:
            return Response({'detail': 'Debe adjuntar al menos una imagen en el campo "imagen".'},
                            status=status.HTTP_400_BAD_REQUEST)

        count_actual = acontecimiento.fotos.count()
        if count_actual + len(archivos) > 10:
            return Response(
                {'detail': f'Solo se permiten 10 fotos. Actualmente tiene {count_actual}.'},
                status=status.HTTP_400_BAD_REQUEST)

        creadas = []
        errores = []
        for archivo in archivos:
            count_actual += 1
            if count_actual > 10:
                break
            public_id = self._nombre_foto(acontecimiento, count_actual)
            try:
                subida = cloudinary_service.subir_foto(
                    archivo,
                    public_id=public_id,
                    folder='sdies/acontecimientos',
                    transformar=False,
                )
                foto = FotoAcontecimiento.objects.create(
                    acontecimiento=acontecimiento,
                    url=subida['secure_url'],
                    public_id=subida['public_id'],
                    orden=count_actual,
                    descripcion=request.data.get('descripcion', ''),
                )
                creadas.append(FotoAcontecimientoSerializer(foto).data)
            except ServiceNotConfigured as e:
                errores.append(str(e))
            except Exception:
                errores.append(f'No se pudo subir {archivo.name}.')

        return Response({'creadas': creadas, 'errores': errores}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['delete'], url_path='fotos/(?P<foto_id>[^/.]+)')
    def eliminar_foto(self, request, pk=None, foto_id=None):
        acontecimiento = self.get_object()
        foto = acontecimiento.fotos.filter(pk=foto_id).first()
        if not foto:
            return Response({'detail': 'Foto no encontrada.'}, status=status.HTTP_404_NOT_FOUND)
        if foto.public_id:
            try:
                cloudinary_service.eliminar_foto(foto.public_id)
            except Exception:
                pass
        foto.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CharInFilter(BaseInFilter, django_filters.CharFilter):
    pass


def _membresias_para_selector(request):
    """Membresías buscables sin aplicar el alcance de congregación del rol."""
    qs = Membresia.objects.select_related('tercero').order_by(
        'tercero__apellido1', 'tercero__nombre1')
    term = (request.query_params.get('search') or '').strip()
    if term:
        qs = qs.filter(
            Q(tercero__cedula__icontains=term)
            | Q(tercero__nombre1__icontains=term)
            | Q(tercero__nombre2__icontains=term)
            | Q(tercero__apellido1__icontains=term)
            | Q(tercero__apellido2__icontains=term)
            | Q(tercero__razon_social__icontains=term)
        )
    return qs


# Ranuras fijas de fotos de Asistencia: tipo -> (campo URL, campo public_id).
FOTOS_ASISTENCIA = {
    'grupo': ('foto_grupo', 'foto_grupo_public_id'),
    'predicador': ('foto_predicador', 'foto_predicador_public_id'),
}


class AsistenciaFilter(django_filters.FilterSet):
    congregacion = CharInFilter(field_name='congregacion__codigo', lookup_expr='in')
    fecha__gte = django_filters.DateFilter(field_name='fecha', lookup_expr='gte')
    fecha__lte = django_filters.DateFilter(field_name='fecha', lookup_expr='lte')

    class Meta:
        model = Asistencia
        fields = []


class AsistenciaViewSet(AuditMixin, HardDeleteMixin, viewsets.ModelViewSet):
    pagination_class = StandardPagination
    serializer_class = AsistenciaSerializer
    module = 'asistencia'
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_class = AsistenciaFilter
    search_fields = [
        'comentarios', 'tema_predicacion', 'congregacion__codigo', 'congregacion__nombre',
        'predicador__tercero__cedula', 'predicador__tercero__nombre1',
        'predicador__tercero__nombre2', 'predicador__tercero__apellido1',
        'predicador__tercero__apellido2',
    ]
    ordering_fields = ['fecha', 'congregacion', 'subtotal', 'total']
    ordering = ['-fecha', 'congregacion']
    queryset = Asistencia.objects.all().select_related('congregacion', 'predicador__tercero')

    def get_queryset(self):
        qs = super().get_queryset()
        scope = user_scope(self.request.user)
        if scope['congregaciones'] is not None:
            qs = qs.filter(congregacion__codigo__in=scope['congregaciones'])
        # Permitir ordenar por totales calculados
        ordering = self.request.query_params.get('ordering', '')
        campo = ordering.lstrip('-')
        if campo == 'total':
            qs = qs.annotate(
                total=(F('creyentes') + F('simpatizantes') + F('visitas')
                       + F('ninos') + F('online'))
            )
        if campo == 'subtotal':
            qs = qs.annotate(
                subtotal=F('creyentes') + F('simpatizantes') + F('visitas')
            )
        return qs

    @action(detail=False, methods=['get'], url_path='predicadores')
    def predicadores(self, request):
        """Búsqueda de predicadores sin alcance de congregación."""
        qs = _membresias_para_selector(request)
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = MembresiaSelectorSerializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = MembresiaSelectorSerializer(qs, many=True)
        return Response(serializer.data)

    def perform_create(self, serializer):
        serializer.save()
        self._log('create', serializer.instance, before=None, after=self._snapshot(serializer.instance))

    def perform_update(self, serializer):
        before = self._snapshot(serializer.instance)
        serializer.save()
        self._log('update', serializer.instance, before=before, after=self._snapshot(serializer.instance))

    @staticmethod
    def _borrar_en_cloudinary(public_id):
        if not public_id:
            return
        try:
            cloudinary_service.eliminar_foto(public_id)
        except Exception:
            # Best-effort: la operación local no debe fallar por Cloudinary.
            pass

    @action(detail=True, methods=['post', 'delete'],
            url_path=r'foto/(?P<tipo>grupo|predicador)',
            parser_classes=[MultiPartParser, FormParser])
    def foto(self, request, pk=None, tipo=None):
        """Sube/reemplaza o elimina una de las dos fotos de la asistencia."""
        asistencia = self.get_object()
        campo_url, campo_public_id = FOTOS_ASISTENCIA[tipo]

        if request.method == 'DELETE':
            self._borrar_en_cloudinary(getattr(asistencia, campo_public_id))
            setattr(asistencia, campo_url, '')
            setattr(asistencia, campo_public_id, '')
            asistencia.save(update_fields=[campo_url, campo_public_id, 'updated_at'])
            return Response(status=status.HTTP_204_NO_CONTENT)

        archivo = request.FILES.get('imagen')
        if not archivo:
            return Response({'detail': 'Debe adjuntar una imagen en el campo "imagen".'},
                            status=status.HTTP_400_BAD_REQUEST)
        if archivo.size > 5 * 1024 * 1024:
            return Response({'detail': 'La imagen no puede superar los 5 MB.'},
                            status=status.HTTP_400_BAD_REQUEST)
        if archivo.content_type not in {'image/jpeg', 'image/png', 'image/webp'}:
            return Response({'detail': 'Formato no permitido. Use JPG, PNG o WebP.'},
                            status=status.HTTP_400_BAD_REQUEST)

        try:
            subida = cloudinary_service.subir_foto(
                archivo,
                public_id=f'{tipo}_{asistencia.id}',
                folder=f'sdies/asistencias/{asistencia.congregacion_id}',
                transformar=False,
            )
        except ServiceNotConfigured as e:
            return Response({'detail': str(e)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except Exception:
            return Response({'detail': 'No se pudo subir la imagen.'},
                            status=status.HTTP_502_BAD_GATEWAY)

        # Si la congregación cambió, la foto anterior quedó en otra carpeta.
        anterior = getattr(asistencia, campo_public_id)
        if anterior and anterior != subida['public_id']:
            self._borrar_en_cloudinary(anterior)

        setattr(asistencia, campo_url, subida['secure_url'])
        setattr(asistencia, campo_public_id, subida['public_id'])
        asistencia.save(update_fields=[campo_url, campo_public_id, 'updated_at'])
        return Response(self.get_serializer(asistencia).data)

    def perform_destroy(self, instance):
        for campo_url, campo_public_id in FOTOS_ASISTENCIA.values():
            self._borrar_en_cloudinary(getattr(instance, campo_public_id))
        instance.delete()


class VisitacionViewSet(AuditMixin, HardDeleteMixin, viewsets.ModelViewSet):
    pagination_class = StandardPagination
    serializer_class = VisitacionSerializer
    module = 'visitacion'
    permission_classes = [IsAuthenticated]
    filter_backends = [DjangoFilterBackend, filters.SearchFilter, filters.OrderingFilter]
    filterset_fields = ['congregacion', 'fecha', 'modo']
    search_fields = [
        'objeto_visita', 'comentarios',
        'visitado__cedula', 'visitado__nombre1', 'visitado__nombre2',
        'visitado__apellido1', 'visitado__apellido2', 'visitado__razon_social',
        'responsable__tercero__cedula', 'responsable__tercero__nombre1',
        'responsable__tercero__apellido1',
        'congregacion__codigo', 'congregacion__nombre',
    ]
    ordering_fields = ['fecha', 'congregacion', 'item']
    ordering = ['-fecha', 'congregacion', 'item']
    queryset = Visitacion.objects.all().select_related(
        'congregacion', 'visitado', 'responsable__tercero')

    def get_queryset(self):
        qs = super().get_queryset()
        scope = user_scope(self.request.user)
        if scope['congregaciones'] is not None:
            qs = qs.filter(congregacion__codigo__in=scope['congregaciones'])
        return qs

    @action(detail=False, methods=['get'], url_path='responsables')
    def responsables(self, request):
        """Búsqueda de responsables sin alcance de congregación."""
        qs = _membresias_para_selector(request)
        page = self.paginate_queryset(qs)
        if page is not None:
            serializer = MembresiaSelectorSerializer(page, many=True)
            return self.get_paginated_response(serializer.data)
        serializer = MembresiaSelectorSerializer(qs, many=True)
        return Response(serializer.data)

    def perform_create(self, serializer):
        serializer.save()
        self._log('create', serializer.instance, before=None, after=self._snapshot(serializer.instance))

    def perform_update(self, serializer):
        before = self._snapshot(serializer.instance)
        serializer.save()
        self._log('update', serializer.instance, before=before, after=self._snapshot(serializer.instance))
