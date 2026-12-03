from rest_framework import serializers
from apps.banking.models import (
    CuentaBancaria, TransaccionBancaria, ConciliacionBancaria,
    ReglaClasificacion, CuentaContraparte,
)


class CuentaBancariaSerializer(serializers.ModelSerializer):
    class Meta:
        model  = CuentaBancaria
        fields = ['id', 'nombre', 'banco', 'numero_cuenta', 'tipo', 'moneda',
                  'cuenta_contable', 'saldo_inicial', 'fecha_apertura',
                  'is_active', 'swift', 'created_at']
        read_only_fields = ['id', 'created_at']

    def create(self, validated_data):
        return CuentaBancaria.objects.create(
            created_by=self.context['request'].user,
            **validated_data
        )


class TransaccionBancariaSerializer(serializers.ModelSerializer):
    tipo_display   = serializers.CharField(source='get_tipo_display',   read_only=True)
    estado_display = serializers.CharField(source='get_estado_display', read_only=True)

    class Meta:
        model  = TransaccionBancaria
        fields = ['id', 'cuenta_bancaria', 'fecha', 'descripcion', 'referencia',
                  'tipo', 'tipo_display', 'monto', 'saldo', 'estado', 'estado_display',
                  'asiento', 'origen', 'created_at']
        read_only_fields = ['id', 'created_at']

    def create(self, validated_data):
        return TransaccionBancaria.objects.create(
            created_by=self.context['request'].user,
            **validated_data
        )


class ConciliacionBancariaSerializer(serializers.ModelSerializer):
    estado_display = serializers.CharField(source='get_estado_display', read_only=True)

    class Meta:
        model  = ConciliacionBancaria
        fields = ['id', 'cuenta_bancaria', 'periodo', 'fecha_extracto',
                  'saldo_extracto', 'saldo_libros', 'diferencia',
                  'estado', 'estado_display', 'notas',
                  'cerrada_por', 'fecha_cierre', 'created_at']
        read_only_fields = ['id', 'created_at']

    def create(self, validated_data):
        return ConciliacionBancaria.objects.create(
            created_by=self.context['request'].user,
            **validated_data
        )


class ReglaClasificacionSerializer(serializers.ModelSerializer):
    cuenta_descripcion        = serializers.CharField(source='cuenta.descripcion', read_only=True)
    tercero_nombre            = serializers.CharField(source='tercero.nombre_completo', read_only=True)
    centro_costo_descripcion  = serializers.CharField(source='centro_costo.descripcion', read_only=True)

    class Meta:
        model  = ReglaClasificacion
        fields = ['id', 'tercero', 'tercero_nombre', 'patron',
                  'cuenta', 'cuenta_descripcion', 'centro_costo',
                  'centro_costo_descripcion', 'prioridad', 'valor', 'created_at']
        read_only_fields = ['id', 'created_at']

    def validate(self, attrs):
        if not attrs.get('tercero') and not (attrs.get('patron') or '').strip():
            raise serializers.ValidationError(
                'Indique un tercero o un patrón (concepto) para la regla.')
        return attrs

    def create(self, validated_data):
        return ReglaClasificacion.objects.create(
            created_by=self.context['request'].user,
            **validated_data
        )


class CuentaContraparteSerializer(serializers.ModelSerializer):
    tercero_nombre = serializers.CharField(source='tercero.nombre_completo', read_only=True)

    class Meta:
        model  = CuentaContraparte
        fields = ['id', 'tercero', 'tercero_nombre', 'numero_cuenta', 'created_at']
        read_only_fields = ['id', 'created_at']

    def create(self, validated_data):
        return CuentaContraparte.objects.create(
            created_by=self.context['request'].user,
            **validated_data
        )
