from rest_framework import serializers

from apps.accounting.models import Idioma


class IdiomaSerializer(serializers.ModelSerializer):
    class Meta:
        model  = Idioma
        fields = ['CodIdioma', 'Idioma', 'activo']
        read_only_fields = ['activo']

    def validate_CodIdioma(self, value):
        value = (value or '').strip().upper()
        if not value:
            raise serializers.ValidationError('El código es obligatorio.')
        if len(value) > 3:
            raise serializers.ValidationError('El código admite máximo 3 caracteres.')
        if self.instance and value != self.instance.CodIdioma:
            raise serializers.ValidationError(
                'No se puede modificar el código del idioma.')
        return value

    def validate_Idioma(self, value):
        value = (value or '').strip()
        if not value:
            raise serializers.ValidationError('El nombre es obligatorio.')
        return value
