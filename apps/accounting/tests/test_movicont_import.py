"""Tests del endpoint de importación a MoviCont (importación real y simulación).

La simulación (`simular: true`) valida igual que la importación real pero no
escribe nada; el importador bancario la usa antes de habilitar la importación.
"""
import datetime

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Comprobante, Cuenta, CentroCosto, MoviCont, Tercero
from apps.users.models import User

IMPORTAR = '/api/movicont/importar/'


def _registro(**over):
    base = {
        'cod_comprob': 'CC',
        'num_comprob': 10,
        'item_comprob': 1,
        'cuenta': '110505',
        'doc_ref': 'Bank 2025-1',
        'observacion': 'PRUEBA',
        'cedula': '1001',
        'centro_costo': '01',
        'doc_soporte': '',
        'vr_debitos': 100,
        'vr_creditos': 0,
        'fecha': '2025-06-01',
    }
    base.update(over)
    return base


class ImportarMoviContTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.comprobante = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.cuenta = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general', es_detalle=True, is_active=True)
        self.cuenta_no_detalle = Cuenta.objects.create(
            codigo='1105', descripcion='Caja y bancos', es_detalle=False, is_active=True)
        self.centro = CentroCosto.objects.create(codigo='01', descripcion='Principal')
        self.tercero = Tercero.objects.create(
            cedula='1001', tipo_persona='N', nombre1='Ana', apellido1='Lopez')

    def _post(self, registros, simular, modo='solo_nuevos'):
        return self.client.post(IMPORTAR, {'modo': modo, 'registros': registros,
                                           'simular': simular}, format='json')

    def test_simular_no_escribe(self):
        r = self._post([_registro()], simular=True)
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['simulado'])
        self.assertEqual(r.data['creados'], 1)
        self.assertEqual(r.data['errores'], [])
        self.assertEqual(MoviCont.objects.count(), 0)

    def test_simular_reporta_los_mismos_errores_que_la_importacion(self):
        reg = _registro(cuenta='1105')  # existe pero no es de detalle
        sim = self._post([reg], simular=True)
        real = self._post([reg], simular=False)
        self.assertEqual(sim.status_code, 200)
        self.assertEqual(len(sim.data['errores']), 1)
        self.assertEqual(sim.data['errores'], real.data['errores'])
        self.assertEqual(sim.data['creados'], 0)
        self.assertEqual(MoviCont.objects.count(), 0)

    def test_importacion_real_crea(self):
        r = self._post([_registro()], simular=False)
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data['simulado'])
        self.assertEqual(r.data['creados'], 1)
        self.assertEqual(MoviCont.objects.count(), 1)
        m = MoviCont.objects.get()
        self.assertEqual(m.observacion, 'PRUEBA')
        self.assertEqual(m.fecha, datetime.date(2025, 6, 1))

    def test_simular_no_modifica_existentes(self):
        self._post([_registro(observacion='ORIGINAL')], simular=False)
        sim = self._post([_registro(observacion='CAMBIADA')], simular=True, modo='ambos')
        self.assertEqual(sim.status_code, 200)
        self.assertEqual(sim.data['actualizados'], 1)
        self.assertEqual(MoviCont.objects.get().observacion, 'ORIGINAL')

    def test_simular_omite_existentes_en_solo_nuevos(self):
        self._post([_registro()], simular=False)
        sim = self._post([_registro()], simular=True)
        self.assertEqual(sim.data['omitidos'], 1)
        self.assertEqual(sim.data['creados'], 0)
        self.assertEqual(MoviCont.objects.count(), 1)

    def test_simular_con_datos_invalidos_no_escribe(self):
        r = self._post([_registro(cedula='NOEXISTE')], simular=True)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.data['errores']), 1)
        self.assertEqual(MoviCont.objects.count(), 0)
