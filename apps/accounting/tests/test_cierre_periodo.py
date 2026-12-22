"""Pruebas del cierre anual de cuentas de resultado."""
from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import (
    CentroCosto, Comprobante, Cuenta, MoviCont, Tercero,
)
from apps.users.models import User

PROPUESTA = '/api/movicont/cierre-periodo/propuesta/'
EXPORTAR = '/api/movicont/cierre-periodo/exportar/'


class CierrePeriodoTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='cierre', email='cierre@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.libro = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.cierre = Comprobante.objects.create(codigo='zCP26', descripcion='Cierre 2026')
        self.ingreso = Cuenta.objects.create(
            codigo='410505', descripcion='Ingresos', naturaleza='C', es_detalle=True)
        self.gasto = Cuenta.objects.create(
            codigo='510505', descripcion='Gastos', naturaleza='D', es_detalle=True)
        self.activo = Cuenta.objects.create(
            codigo='110505', descripcion='Caja', naturaleza='D', es_detalle=True)
        self.receptora = Cuenta.objects.create(
            codigo='310526', descripcion='Resultado 2026', naturaleza='C', es_detalle=True)
        self.centro1 = CentroCosto.objects.create(codigo='01', descripcion='Principal')
        self.centro2 = CentroCosto.objects.create(codigo='02', descripcion='Secundario')
        self.tercero1 = Tercero.objects.create(cedula='1001', nombre1='Ana')
        self.tercero2 = Tercero.objects.create(cedula='1002', nombre1='Luis')
        self.receptor = Tercero.objects.create(cedula='9999', nombre1='Cierre')
        self.secuencia = 0
        self.params = {
            'fecha_desde': '2026-01-01',
            'fecha_hasta': '2026-12-31',
            'fecha_cierre': '2026-12-31',
            'cuenta_cierre': '310526',
            'cod_comprob': 'zCP26',
            'centro_cierre': '01',
            'tercero_cierre': '9999',
            'observacion': 'Cierre de Periodo 2026',
        }

    def _mov(self, cuenta, debito=0, credito=0, centro=None, tercero=None,
             fecha=date(2026, 6, 30)):
        self.secuencia += 1
        return MoviCont.objects.create(
            cod_comprob=self.libro, num_comprob=self.secuencia, item_comprob=1,
            fecha=fecha, cuenta=cuenta, centro_costo=centro, cedula=tercero,
            doc_ref='.', observacion='Movimiento', doc_soporte='.',
            vr_debitos=debito, vr_creditos=credito)

    def _propuesta(self, **cambios):
        r = self.client.post(PROPUESTA, {**self.params, **cambios}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    def _exportar(self, simular, **cambios):
        return self.client.post(
            EXPORTAR, {**self.params, **cambios, 'simular': simular}, format='json')

    @staticmethod
    def _linea(data, cuenta, centro='', tercero=''):
        return next(r for r in data['registros']
                    if r['cuenta'] == cuenta and r['centro_costo'] == centro
                    and r['cedula'] == tercero)

    def test_agrupa_por_cuenta_centro_tercero_y_cancela(self):
        self._mov(self.ingreso, credito=600, centro=self.centro1, tercero=self.tercero1)
        self._mov(self.ingreso, credito=400, centro=self.centro1, tercero=self.tercero1)
        self._mov(self.ingreso, credito=200, centro=self.centro2, tercero=self.tercero1)
        self._mov(self.gasto, debito=300, centro=self.centro1, tercero=self.tercero1)
        self._mov(self.activo, debito=999, centro=self.centro1, tercero=self.tercero1)
        self._mov(self.ingreso, credito=500, fecha=date(2025, 12, 31))

        data = self._propuesta()
        self.assertEqual(data['grupos'], 3)
        self.assertEqual(len(data['registros']), 4)
        self.assertEqual(Decimal(self._linea(data, '410505', '01', '1001')['vr_debitos']), 1000)
        self.assertEqual(Decimal(self._linea(data, '410505', '02', '1001')['vr_debitos']), 200)
        self.assertEqual(Decimal(self._linea(data, '510505', '01', '1001')['vr_creditos']), 300)
        receptor = self._linea(data, '310526', '01', '9999')
        self.assertEqual(Decimal(receptor['vr_creditos']), 900)
        self.assertEqual(Decimal(receptor['vr_debitos']), 0)
        self.assertEqual(data['totales']['debitos'], '1200.00')
        self.assertEqual(data['totales']['creditos'], '1200.00')
        self.assertEqual(data['totales']['diferencia'], '0.00')

    def test_conserva_dimensiones_nulas_y_omite_grupos_en_cero(self):
        self._mov(self.ingreso, credito=100)
        self._mov(self.gasto, debito=100)
        self._mov(self.ingreso, credito=50, centro=self.centro1)
        self._mov(self.ingreso, debito=50, centro=self.centro1)

        data = self._propuesta()
        self.assertEqual(len(data['registros']), 2)
        ingreso = self._linea(data, '410505')
        gasto = self._linea(data, '510505')
        self.assertEqual(Decimal(ingreso['vr_debitos']), 100)
        self.assertEqual(Decimal(gasto['vr_creditos']), 100)
        self.assertFalse(any(r['cuenta'] == '310526' for r in data['registros']))
        self.assertEqual(data['totales']['diferencia'], '0.00')

    def test_perdida_se_recibe_al_debito(self):
        self._mov(self.ingreso, credito=100)
        self._mov(self.gasto, debito=400)
        data = self._propuesta()
        receptor = self._linea(data, '310526', '01', '9999')
        self.assertEqual(Decimal(receptor['vr_debitos']), 300)
        self.assertEqual(Decimal(receptor['vr_creditos']), 0)
        self.assertEqual(data['totales']['debitos'], '400.00')
        self.assertEqual(data['totales']['creditos'], '400.00')

    def test_saldos_contrarios_se_cancelan_con_valores_positivos(self):
        self._mov(self.ingreso, debito=50)
        self._mov(self.gasto, credito=70)
        data = self._propuesta()
        self.assertEqual(Decimal(self._linea(data, '410505')['vr_creditos']), 50)
        self.assertEqual(Decimal(self._linea(data, '510505')['vr_debitos']), 70)
        self.assertEqual(Decimal(self._linea(data, '310526', '01', '9999')['vr_creditos']), 20)
        self.assertTrue(all(Decimal(r['vr_debitos']) >= 0 and Decimal(r['vr_creditos']) >= 0
                            for r in data['registros']))
        self.assertTrue(any('saldos contrarios' in a for a in data['advertencias']))

    def test_simulacion_no_escribe_ni_avanza_numerador(self):
        self._mov(self.ingreso, credito=1000)
        self._mov(self.gasto, debito=400)
        antes = MoviCont.objects.count()
        r = self._exportar(simular=True)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['creados'], 3)
        self.assertEqual(MoviCont.objects.count(), antes)
        self.assertFalse(MoviCont.objects.filter(cod_comprob=self.cierre).exists())
        self.cierre.refresh_from_db()
        self.assertEqual(self.cierre.ultimo_numero, 0)

    def test_importacion_real_numera_crea_y_evita_duplicados(self):
        MoviCont.objects.create(
            cod_comprob=self.cierre, num_comprob=7, item_comprob=1,
            fecha=date(2025, 12, 31), cuenta=self.receptora,
            doc_ref='ANTERIOR', observacion='Anterior', doc_soporte='.', vr_debitos=1)
        self._mov(self.ingreso, credito=1000)
        self._mov(self.gasto, debito=400)

        r = self._exportar(simular=False)
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['creados'], 3)
        self.assertEqual(r.data['num_comprob'], 8)
        creadas = list(MoviCont.objects.filter(
            cod_comprob=self.cierre, num_comprob=8).order_by('item_comprob'))
        self.assertEqual([m.item_comprob for m in creadas], [1, 2, 3])
        self.assertEqual(sum(m.vr_debitos for m in creadas),
                         sum(m.vr_creditos for m in creadas))
        self.cierre.refresh_from_db()
        self.assertEqual(self.cierre.ultimo_numero, 8)

        repetido = self._exportar(simular=False)
        self.assertEqual(repetido.status_code, 400)
        self.assertIn('Ya existe un cierre', repetido.data['detail'])
        self.assertEqual(MoviCont.objects.filter(cod_comprob=self.cierre, num_comprob=8).count(), 3)

    def test_error_real_revierte_todo_el_comprobante(self):
        self._mov(self.ingreso, credito=1000)
        self.ingreso.is_active = False
        self.ingreso.save()

        r = self._exportar(simular=False)
        self.assertEqual(r.status_code, 400)
        self.assertTrue(r.data['errores'])
        self.assertFalse(MoviCont.objects.filter(cod_comprob=self.cierre).exists())
        self.cierre.refresh_from_db()
        self.assertEqual(self.cierre.ultimo_numero, 0)

    def test_sin_saldos_devuelve_propuesta_vacia(self):
        self._mov(self.activo, debito=100)
        data = self._propuesta()
        self.assertEqual(data['registros'], [])
        self.assertTrue(any('No hay saldos' in a for a in data['advertencias']))
        r = self._exportar(simular=True)
        self.assertEqual(r.status_code, 400)

    def test_cuenta_receptora_invalida_es_rechazada(self):
        r = self.client.post(PROPUESTA, {**self.params, 'cuenta_cierre': '410505'}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('no puede ser de clase 4 o 5', r.data['detail'])
