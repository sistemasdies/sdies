from rest_framework import serializers

from apps.actividades.models import Acontecimiento, FotoAcontecimiento, Asistencia, Visitacion
from apps.membresia.models import Membresia
from apps.users.services.scopes import user_scope


class FotoAcontecimientoSerializer(serializers.ModelSerializer):
    class Meta:
        model = FotoAcontecimiento
        fields = ['id', 'url', 'public_id', 'orden', 'descripcion', 'created_at']
        read_only_fields = ['id', 'created_at']


class AcontecimientoSerializer(serializers.ModelSerializer):
    congregacion_nombre = serializers.SerializerMethodField()
    fotos = FotoAcontecimientoSerializer(many=True, read_only=True)
    cantidad_fotos = serializers.SerializerMethodField()

    class Meta:
        model = Acontecimiento
        fields = [
            'id', 'item', 'congregacion', 'congregacion_nombre',
            'fecha', 'titulo', 'comentarios', 'fotos', 'cantidad_fotos',
        ]
        read_only_fields = ['id', 'item']

    def get_congregacion_nombre(self, obj):
        return obj.congregacion.nombre if obj.congregacion_id else ''

    def get_cantidad_fotos(self, obj):
        return obj.fotos.count()

    def validate(self, data):
        congregacion = data.get('congregacion')
        if not congregacion:
            raise serializers.ValidationError({'congregacion': 'La congregación es obligatoria.'})
        return data

    def create(self, validated_data):
        congregacion = validated_data['congregacion']
        ultimo = Acontecimiento.objects.filter(congregacion=congregacion).order_by('item').last()
        validated_data['item'] = (ultimo.item + 1) if ultimo else 1
        return super().create(validated_data)


class AsistenciaSerializer(serializers.ModelSerializer):
    congregacion_nombre = serializers.SerializerMethodField()
    predicador_cedula   = serializers.SerializerMethodField()
    predicador_nombre   = serializers.SerializerMethodField()
    subtotal = serializers.SerializerMethodField()
    total = serializers.SerializerMethodField()

    class Meta:
        model = Asistencia
        fields = [
            'id', 'fecha', 'congregacion', 'congregacion_nombre',
            'creyentes', 'simpatizantes', 'visitas', 'subtotal', 'ninos', 'online',
            'tema_predicacion', 'predicador', 'predicador_cedula', 'predicador_nombre',
            'comentarios', 'total', 'foto_grupo', 'foto_predicador',
        ]
        read_only_fields = ['id', 'foto_grupo', 'foto_predicador']

    def get_congregacion_nombre(self, obj):
        return obj.congregacion.nombre if obj.congregacion_id else ''

    def get_predicador_cedula(self, obj):
        return obj.predicador.tercero_id if obj.predicador_id else ''

    def get_predicador_nombre(self, obj):
        return obj.predicador.nombre_completo if obj.predicador_id else ''

    def get_subtotal(self, obj):
        return (obj.creyentes or 0) + (obj.simpatizantes or 0) + (obj.visitas or 0)

    def get_total(self, obj):
        return ((obj.creyentes or 0) + (obj.simpatizantes or 0) + (obj.visitas or 0)
                + (obj.ninos or 0) + (obj.online or 0))

    def validate(self, data):
        for campo in ('creyentes', 'simpatizantes', 'visitas', 'ninos', 'online'):
            val = data.get(campo, 0)
            if val is not None and val < 0:
                raise serializers.ValidationError({campo: 'El valor no puede ser negativo.'})
        return data

    def validate_tema_predicacion(self, value):
        return (value or '').strip()


class VisitacionSerializer(serializers.ModelSerializer):
    congregacion_nombre = serializers.SerializerMethodField()
    visitado_cedula     = serializers.SerializerMethodField()
    visitado_nombre     = serializers.SerializerMethodField()
    responsable_cedula  = serializers.SerializerMethodField()
    responsable_nombre  = serializers.SerializerMethodField()
    modo_label          = serializers.SerializerMethodField()

    class Meta:
        model = Visitacion
        fields = [
            'id', 'item', 'congregacion', 'congregacion_nombre',
            'fecha', 'modo', 'modo_label',
            'visitado', 'visitado_cedula', 'visitado_nombre',
            'objeto_visita', 'comentarios',
            'responsable', 'responsable_cedula', 'responsable_nombre',
        ]
        read_only_fields = ['id', 'item']

    def get_congregacion_nombre(self, obj):
        return obj.congregacion.nombre if obj.congregacion_id else ''

    def get_visitado_cedula(self, obj):
        return obj.visitado.cedula if obj.visitado_id else ''

    def get_visitado_nombre(self, obj):
        return obj.visitado.nombre_completo if obj.visitado_id else ''

    def get_responsable_cedula(self, obj):
        return obj.responsable.tercero.cedula if obj.responsable_id and obj.responsable.tercero_id else ''

    def get_responsable_nombre(self, obj):
        return obj.responsable.nombre_completo if obj.responsable_id else ''

    def get_modo_label(self, obj):
        return dict(Visitacion.MODO_CHOICES).get(obj.modo, obj.modo)

    def _valor(self, data, campo):
        """Valor del payload o, en un PATCH parcial, el de la instancia."""
        if campo in data:
            return data.get(campo)
        return getattr(self.instance, campo, None) if self.instance else None

    def validate(self, data):
        congregacion = self._valor(data, 'congregacion')
        fecha        = self._valor(data, 'fecha')
        visitado     = self._valor(data, 'visitado')
        responsable  = self._valor(data, 'responsable')

        if not congregacion:
            raise serializers.ValidationError({'congregacion': 'La congregación es obligatoria.'})
        if not fecha:
            raise serializers.ValidationError({'fecha': 'La fecha es obligatoria.'})
        if not visitado:
            raise serializers.ValidationError({'visitado': 'El visitado es obligatorio.'})
        if not responsable:
            raise serializers.ValidationError({'responsable': 'El responsable es obligatorio.'})

        if visitado.tipo_persona != 'N':
            raise serializers.ValidationError(
                {'visitado': 'El visitado debe ser una persona natural.'})

        # Los permisos dependen solo de la congregación que hizo la visita.
        request = self.context.get('request')
        if request:
            scope = user_scope(request.user)
            if scope['congregaciones'] is not None:
                if congregacion.codigo not in scope['congregaciones']:
                    raise serializers.ValidationError(
                        {'congregacion': 'No tiene permiso para esta congregación.'})
        return data

    def create(self, validated_data):
        congregacion = validated_data['congregacion']
        ultimo = Visitacion.objects.filter(congregacion=congregacion).order_by('item').last()
        validated_data['item'] = (ultimo.item + 1) if ultimo else 1
        return super().create(validated_data)


class MembresiaSelectorSerializer(serializers.ModelSerializer):
    """Membresía para las lupas de selección de personas.

    No aplica alcance de congregación: el responsable o predicador puede ser de
    cualquier congregación. Devuelve solo lo que necesita el selector.
    """

    nombre_completo = serializers.CharField(read_only=True)
    tercero         = serializers.SerializerMethodField()

    class Meta:
        model  = Membresia
        fields = ['id', 'nombre_completo', 'tercero']

    def get_tercero(self, obj):
        t = obj.tercero
        return {
            'cedula': t.cedula,
            'celular': t.celular,
            'nombre_completo': t.nombre_completo,
        }
