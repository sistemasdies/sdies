from rest_framework import serializers
from apps.banking.models import (
    CuentaBancaria, TransaccionBancaria, ConciliacionBancaria,
    ReglaClasificacion, CuentaContraparte, BorradorImportacion,
)
from apps.accounting.models import Cuenta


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
        def valor(campo):
            if campo in attrs:
                return attrs.get(campo)
            return getattr(self.instance, campo, None) if self.instance else None

        patron   = (valor('patron') or '').strip()
        tercero  = valor('tercero')
        cuenta   = valor('cuenta')
        centro   = valor('centro_costo')

        if not patron and not tercero:
            raise serializers.ValidationError(
                'Indique palabras clave o un tercero para la regla.')

        if patron:
            # El patrón es el criterio; tercero, cuenta y centro de costo son
            # salidas opcionales. Debe definir al menos una.
            if not (tercero or cuenta or centro):
                raise serializers.ValidationError(
                    'Indique al menos un campo a asignar (tercero, cuenta o '
                    'centro de costo).')
        elif not (cuenta or centro):
            # Regla por tercero (criterio): debe asignar cuenta y/o c. costo.
            raise serializers.ValidationError(
                'Indique al menos una cuenta o un centro de costo para la regla.')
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


class BorradorImportacionSerializer(serializers.ModelSerializer):
    """Borrador de importación de extracto bancario (clave cuenta + periodo)."""

    cuenta_banco = serializers.SlugRelatedField(
        slug_field='codigo', queryset=Cuenta.objects.filter(deleted=False))
    cuenta_banco_descripcion = serializers.CharField(
        source='cuenta_banco.descripcion', read_only=True)
    estado_display = serializers.CharField(
        source='get_estado_display', read_only=True)
    en_curso_por_nombre = serializers.CharField(
        source='en_curso_por.NameUser', read_only=True, default=None)

    class Meta:
        model  = BorradorImportacion
        fields = ['id', 'cuenta_banco', 'cuenta_banco_descripcion', 'periodo',
                  'datos', 'estado', 'estado_display', 'en_curso_por',
                  'en_curso_por_nombre', 'inicio_bloqueo',
                  'created_at', 'updated_at']
        read_only_fields = ['id', 'estado', 'estado_display', 'en_curso_por',
                            'en_curso_por_nombre', 'inicio_bloqueo',
                            'created_at', 'updated_at']

    def validate_periodo(self, value):
        value = (value or '').strip()
        if len(value) != 7 or value[4] != '-' or not value[:4].isdigit() \
                or not value[5:].isdigit() or not (1 <= int(value[5:]) <= 12):
            raise serializers.ValidationError('Use el formato AAAA-MM, por ejemplo 2026-01.')
        return value

    def validate_datos(self, value):
        if value is not None and not isinstance(value, dict):
            raise serializers.ValidationError('Los datos del borrador deben ser un objeto.')
        return value or {}

