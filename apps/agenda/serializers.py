from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied

from apps.agenda.models import Evento, TipoEvento
from apps.agenda.permissions import puede_cambiar_bloqueo, solo_toggle_bloqueo
from apps.congregacion.models import Congregacion
from apps.membresia.models import AreaTrabajo
from apps.users.services.scopes import user_scope


class TipoEventoSerializer(serializers.ModelSerializer):
    class Meta:
        model = TipoEvento
        fields = ['id', 'nombre', 'color', 'icono']
        read_only_fields = ['id']

    def validate_nombre(self, value):
        value = (value or '').strip()
        if not value:
            raise serializers.ValidationError('El nombre es obligatorio.')
        return value

    def validate_color(self, value):
        return (value or '').strip() or '#0d6efd'

    def create(self, validated_data):
        request = self.context.get('request')
        validated_data['created_by'] = request.user if request else None
        validated_data['updated_by'] = request.user if request else None
        return super().create(validated_data)

    def update(self, instance, validated_data):
        request = self.context.get('request')
        validated_data['updated_by'] = request.user if request else None
        return super().update(instance, validated_data)


class EventoSerializer(serializers.ModelSerializer):
    tipo_evento_nombre = serializers.CharField(source='tipo_evento.nombre', read_only=True)
    tipo_evento_color  = serializers.CharField(source='tipo_evento.color', read_only=True)
    tipo_evento_icono  = serializers.CharField(source='tipo_evento.icono', read_only=True)
    area_nombre        = serializers.CharField(source='area.nombre_area', read_only=True)
    congregacion_nombre = serializers.CharField(source='congregacion.nombre', read_only=True)
    congregacion_color = serializers.CharField(source='congregacion.color', read_only=True)

    # El frontend envía/recibe los códigos (no los UUID de las claves foráneas).
    area = serializers.SlugRelatedField(
        slug_field='codigo_area', queryset=AreaTrabajo.objects.all())
    congregacion = serializers.SlugRelatedField(
        slug_field='codigo', queryset=Congregacion.objects.all())

    class Meta:
        model = Evento
        fields = [
            'id', 'fecha', 'hora',
            'tipo_evento', 'tipo_evento_nombre', 'tipo_evento_color', 'tipo_evento_icono',
            'area', 'area_nombre',
            'congregacion', 'congregacion_nombre', 'congregacion_color',
            'descripcion', 'comentarios', 'color', 'SwBloqueado',
        ]
        read_only_fields = ['id']

    def _valor(self, data, campo):
        """Valor del payload o, en un PATCH parcial, el de la instancia."""
        if campo in data:
            return data.get(campo)
        return getattr(self.instance, campo, None) if self.instance else None

    def validate_color(self, value):
        return (value or '').strip() or '#0d6efd'

    def validate(self, data):
        request = self.context.get('request')
        user = request.user if request else None

        # Un evento bloqueado solo admite cambiar SwBloqueado (On/Off) por
        # quien tiene permiso de edición o el rol Administrador.
        if self.instance and self.instance.SwBloqueado:
            if not puede_cambiar_bloqueo(user):
                raise PermissionDenied('Este evento está bloqueado; no puede editarlo.')
            if not solo_toggle_bloqueo(self.initial_data or {}):
                raise PermissionDenied(
                    'Este evento está bloqueado; desbloquéelo antes de editarlo.')

        if self.instance is None and data.get('SwBloqueado') and not puede_cambiar_bloqueo(user):
            raise PermissionDenied('No tiene permiso para crear eventos bloqueados.')

        fecha         = self._valor(data, 'fecha')
        hora          = self._valor(data, 'hora')
        tipo_evento   = self._valor(data, 'tipo_evento')
        area          = self._valor(data, 'area')
        congregacion  = self._valor(data, 'congregacion')
        descripcion   = self._valor(data, 'descripcion')

        if not fecha:
            raise serializers.ValidationError({'fecha': 'La fecha es obligatoria.'})
        if not hora:
            raise serializers.ValidationError({'hora': 'La hora es obligatoria.'})
        if not tipo_evento:
            raise serializers.ValidationError({'tipo_evento': 'El tipo de evento es obligatorio.'})
        if not area:
            raise serializers.ValidationError({'area': 'El área de trabajo es obligatoria.'})
        if not congregacion:
            raise serializers.ValidationError({'congregacion': 'La congregación es obligatoria.'})
        if not (descripcion or '').strip():
            raise serializers.ValidationError({'descripcion': 'La descripción es obligatoria.'})

        # Escritura controlada por alcance de congregación. La lectura es global;
        # solo adicionar/editar/mover/borrar están restringidos por congregación.
        if request and congregacion is not None:
            permitidas = user_scope(request.user)['congregaciones']
            if permitidas is not None and congregacion.codigo not in permitidas:
                raise serializers.ValidationError(
                    {'congregacion': 'No tiene permiso para esta congregación.'})

        return data

    def create(self, validated_data):
        request = self.context.get('request')
        validated_data['created_by'] = request.user if request else None
        validated_data['updated_by'] = request.user if request else None
        return super().create(validated_data)

    def update(self, instance, validated_data):
        request = self.context.get('request')
        validated_data['updated_by'] = request.user if request else None
        return super().update(instance, validated_data)
