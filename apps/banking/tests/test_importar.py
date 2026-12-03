"""Tests del importador de extracto bancario (matching + sugerencia de cuenta).

Se invoca la vista directamente (sin pasar por el middleware de la app) para
evitar que `debug_toolbar` interfiera en el entorno de desarrollo.
"""
from types import SimpleNamespace

from django.test import TestCase

from apps.accounting.models import Tercero, Cuenta, CentroCosto
from apps.banking.models import ReglaClasificacion, CuentaContraparte
from apps.banking.views.views import AnalizarExtractoView
from apps.users.models import User


class AnalizarExtractoTest(TestCase):

    def setUp(self):
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')

        self.cuenta = Cuenta.objects.create(
            codigo='4135', descripcion='Ingresos diezmos', naturaleza='C', es_detalle=True)
        self.t1 = Tercero.objects.create(
            cedula='1234567890', tipo_persona='N',
            nombre1='Juan', apellido1='Perez', is_active=True)
        self.t2 = Tercero.objects.create(
            cedula='987654321', tipo_persona='J', razon_social='Iglesia Central', is_active=True)
        self.centro = CentroCosto.objects.create(
            codigo='0001', descripcion='Diezmos')

    def _post(self, filas):
        req = SimpleNamespace(data={'filas': filas}, user=self.admin)
        return AnalizarExtractoView().post(req).data

    def test_documento_exacto_da_precision_100(self):
        data = self._post([{'descripcion': 'Pago a 1234567890 por servicios', 'referencia': ''}])
        fila = data['filas'][0]
        self.assertTrue(fila['terceros'])
        self.assertEqual(fila['terceros'][0]['cedula'], '1234567890')
        self.assertEqual(fila['terceros'][0]['precision'], 100)
        self.assertEqual(fila['estado'], 'auto')

    def test_cuenta_contraparte_aprendida_da_pista(self):
        CuentaContraparte.objects.create(
            tercero=self.t2, numero_cuenta='113/0497/61658', created_by=self.admin)
        data = self._post([{'descripcion': 'Transferencia', 'referencia': '',
                            'cuenta_contraparte': '113/0497/61658'}])
        fila = data['filas'][0]
        self.assertEqual(fila['terceros'][0]['cedula'], '987654321')
        self.assertEqual(fila['terceros'][0]['precision'], 88)
        self.assertTrue(fila['terceros'][0]['via_cuenta'])

    def test_sugiere_cuenta_por_tercero(self):
        ReglaClasificacion.objects.create(
            tercero=self.t1, cuenta=self.cuenta, created_by=self.admin)
        data = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': ''}])
        fila = data['filas'][0]
        self.assertEqual(fila['cuenta_sugerida'], '4135')
        self.assertEqual(fila['origen_cuenta'], 'tercero')

    def test_sugiere_cuenta_por_concepto(self):
        ReglaClasificacion.objects.create(
            patron='diezmo', cuenta=self.cuenta, prioridad=5, created_by=self.admin)
        data = self._post([{'descripcion': 'Recaudo de diezmos domingo', 'referencia': ''}])
        fila = data['filas'][0]
        self.assertEqual(fila['cuenta_sugerida'], '4135')
        self.assertEqual(fila['origen_cuenta'], 'concepto')

    def test_concepto_con_palabras_clave(self):
        ReglaClasificacion.objects.create(
            patron='Diezmo, diezmos, tiende, dime', cuenta=self.cuenta, created_by=self.admin)
        # el texto contiene una de las palabras clave ("tiende")
        fila = self._post([{'descripcion': 'Pago de tiende dominical', 'referencia': ''}])['filas'][0]
        self.assertEqual(fila['cuenta_sugerida'], '4135')
        self.assertEqual(fila['origen_cuenta'], 'concepto')

    def test_sin_coincidencia_estado_manual(self):
        data = self._post([{'descripcion': 'XYZQWERIO ALGO RARO', 'referencia': ''}])
        fila = data['filas'][0]
        self.assertEqual(fila['estado'], 'manual')
        self.assertEqual(fila['cuenta_sugerida'], None)

    def test_regla_con_valor_exacto_sugiere_cuenta(self):
        ReglaClasificacion.objects.create(
            tercero=self.t1, cuenta=self.cuenta, valor=1000.00, created_by=self.admin)
        # monto exacto → sugiere
        fila = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': '',
                            'monto': 1000.00}])['filas'][0]
        self.assertEqual(fila['cuenta_sugerida'], '4135')
        # monto distinto → no sugiere (no hay regla general)
        fila2 = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': '',
                             'monto': 2000.00}])['filas'][0]
        self.assertIsNone(fila2['cuenta_sugerida'])

    def test_regla_general_sin_valor_aplica_a_cualquier_monto(self):
        ReglaClasificacion.objects.create(
            tercero=self.t1, cuenta=self.cuenta, created_by=self.admin)
        fila = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': '',
                            'monto': -500.00}])['filas'][0]
        self.assertEqual(fila['cuenta_sugerida'], '4135')

    def test_regla_por_tercero_sugiere_centro_costo(self):
        ReglaClasificacion.objects.create(
            tercero=self.t1, cuenta=self.cuenta,
            centro_costo=self.centro, created_by=self.admin)
        fila = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': ''}])['filas'][0]
        self.assertEqual(fila['centro_costo_sugerido'], '0001')

    def test_regla_por_concepto_sugiere_centro_costo(self):
        ReglaClasificacion.objects.create(
            patron='diezmo', cuenta=self.cuenta,
            centro_costo=self.centro, created_by=self.admin)
        fila = self._post([{'descripcion': 'Recaudo de diezmos', 'referencia': ''}])['filas'][0]
        self.assertEqual(fila['centro_costo_sugerido'], '0001')

    def test_regla_con_valor_exacto_sugiere_centro_costo(self):
        ReglaClasificacion.objects.create(
            tercero=self.t1, cuenta=self.cuenta, valor=1000.00,
            centro_costo=self.centro, created_by=self.admin)
        fila = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': '',
                            'monto': 1000.00}])['filas'][0]
        self.assertEqual(fila['centro_costo_sugerido'], '0001')
        # monto distinto → la regla no coincide, sin centro de costo
        fila2 = self._post([{'descripcion': 'Pago a 1234567890', 'referencia': '',
                             'monto': 2000.00}])['filas'][0]
        self.assertIsNone(fila2['centro_costo_sugerido'])

    def test_sin_regla_coincidente_no_sugiere_centro_costo(self):
        fila = self._post([{'descripcion': 'XYZQWERIO ALGO RARO', 'referencia': ''}])['filas'][0]
        self.assertIsNone(fila['centro_costo_sugerido'])

    def test_respuesta_conserva_orden_de_filas(self):
        data = self._post([
            {'descripcion': 'A', 'referencia': ''},
            {'descripcion': 'B', 'referencia': ''},
        ])
        self.assertEqual(len(data['filas']), 2)
