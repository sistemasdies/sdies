from rest_framework import viewsets
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView
from rest_framework.response import Response

from apps.core.utils.pagination import StandardPagination
from apps.core.views import HardDeleteMixin

from apps.banking.models import (
    CuentaBancaria, TransaccionBancaria, ConciliacionBancaria,
    ReglaClasificacion, CuentaContraparte,
)
from apps.banking.serializers.serializers import (
    CuentaBancariaSerializer,
    TransaccionBancariaSerializer,
    ConciliacionBancariaSerializer,
    ReglaClasificacionSerializer,
    CuentaContraparteSerializer,
)
from apps.banking.services import conciliacion

from apps.accounting.models import Tercero, Cuenta


class CuentaBancariaViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    serializer_class   = CuentaBancariaSerializer
    module             = 'comprobantes'
    permission_classes = [IsAuthenticated]
    search_fields      = ['nombre', 'banco', 'numero_cuenta']

    def get_queryset(self):
        return CuentaBancaria.objects.filter(deleted=False).order_by('nombre')


class TransaccionBancariaViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    serializer_class   = TransaccionBancariaSerializer
    module             = 'comprobantes'
    permission_classes = [IsAuthenticated]
    pagination_class   = StandardPagination

    def get_queryset(self):
        qs = TransaccionBancaria.objects.filter(deleted=False).order_by('-fecha')
        p  = self.request.query_params
        if p.get('cuenta'):  qs = qs.filter(cuenta_bancaria_id=p['cuenta'])
        if p.get('estado'):  qs = qs.filter(estado=p['estado'])
        if p.get('desde'):   qs = qs.filter(fecha__gte=p['desde'])
        if p.get('hasta'):   qs = qs.filter(fecha__lte=p['hasta'])
        return qs


class ConciliacionBancariaViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    serializer_class   = ConciliacionBancariaSerializer
    module             = 'comprobantes'
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return ConciliacionBancaria.objects.filter(deleted=False).order_by('-created_at')


class ReglaClasificacionViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    """CRUD de reglas de clasificación (tercero→cuenta o concepto→cuenta)."""
    serializer_class   = ReglaClasificacionSerializer
    module             = 'banking'
    permission_classes = [IsAuthenticated]
    search_fields      = ['patron', 'tercero__razon_social', 'cuenta__descripcion']

    def get_queryset(self):
        return ReglaClasificacion.objects.filter(deleted=False).select_related(
            'tercero', 'cuenta', 'centro_costo')


class CuentaContraparteViewSet(HardDeleteMixin, viewsets.ModelViewSet):
    """CRUD de asociaciones aprendidas cuenta bancaria ↔ tercero."""
    serializer_class   = CuentaContraparteSerializer
    module             = 'banking'
    permission_classes = [IsAuthenticated]
    search_fields      = ['numero_cuenta', 'tercero__razon_social']

    def get_queryset(self):
        return CuentaContraparte.objects.filter(deleted=False).select_related('tercero')


class AnalizarExtractoView(APIView):
    """Recibe filas parseadas de un extracto bancario y devuelve, por fila,
    candidatos de tercero (con %), cuenta sugerida y estado."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        filas = request.data.get('filas')
        if not isinstance(filas, list):
            return Response({'detail': 'Se requiere una lista "filas".'}, status=400)

        terceros = list(Tercero.objects.filter(
            deleted=False, is_active=True).values(
                'cedula', 'razon_social', 'nombre1', 'nombre2',
                'apellido1', 'apellido2'))

        for t in terceros:
            t['nombre_completo'] = (
                t['razon_social'] or ' '.join(filter(None, [
                    t['nombre1'], t['nombre2'],
                    t['apellido1'], t['apellido2']])) or t['cedula'])

        indice_terceros = conciliacion.construir_indice_terceros(terceros)
        mapa_cuentas = conciliacion.construir_indice_cuentas_contraparte(
            CuentaContraparte.objects.filter(deleted=False).values('tercero', 'numero_cuenta'))

        reglas = list(ReglaClasificacion.objects.filter(deleted=False).values(
            'tercero', 'patron', 'cuenta', 'centro_costo', 'prioridad', 'valor'))
        por_tercero, por_patron = conciliacion.construir_indice_reglas(reglas)

        descripciones = dict(Cuenta.objects.filter(
            deleted=False).values_list('codigo', 'descripcion'))

        resultado = []
        for fila in filas:
            descripcion = str(fila.get('descripcion') or '')
            referencia  = str(fila.get('referencia') or '')
            cuenta_contraparte = str(fila.get('cuenta_contraparte') or '')
            monto = fila.get('monto')

            texto = f"{descripcion} {referencia}"
            candidatos = conciliacion.buscar_terceros(
                texto, indice_terceros, mapa_cuentas, cuenta_contraparte)

            mejor_precision = candidatos[0]['precision'] if candidatos else 0
            estado = ('auto' if mejor_precision >= 90
                      else 'propuesta' if mejor_precision >= 70
                      else 'manual')

            tercero_cedula = candidatos[0]['cedula'] if candidatos else ''
            cuenta_cod, centro_costo_cod, tercero_sug, origen = conciliacion.sugerir_cuenta(
                descripcion, referencia, tercero_cedula, monto,
                por_tercero, por_patron)

            resultado.append({
                'terceros': candidatos,
                'mejor_precision': mejor_precision,
                'estado': estado,
                'cuenta_sugerida': cuenta_cod or None,
                'cuenta_descripcion': descripciones.get(cuenta_cod, ''),
                'centro_costo_sugerido': centro_costo_cod or None,
                'tercero_sugerido': tercero_sug or None,
                'origen_cuenta': origen,
            })

        return Response({'filas': resultado})
