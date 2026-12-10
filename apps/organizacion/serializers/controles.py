from rest_framework import serializers

from apps.organizacion.models import ControlesGenerales


class ControlesGeneralesSerializer(serializers.ModelSerializer):
    class Meta:
        model = ControlesGenerales
        fields = ['id', 'codigo_tercero_editable', 'updated_at']
        read_only_fields = ['id', 'updated_at']
