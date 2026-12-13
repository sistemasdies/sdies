"""Tests de los datos del Dashboard: estado de resultados sin cierre y cumpleaños."""
import datetime

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Comprobante, Cuenta, CentroCosto, MoviCont, Tercero
from apps.users.models import Role, User

ESTADO = '/api/reports/estado-resultados/'
CUMPLE = '/api/terceros/cumpleanos/'
BALANCE_GENERAL = '/api/reports/balance-general/'
BALANCE_COMP = '/api/reports/balance-comprobacion/'
AUXILIARES = '/api/reports/auxiliares/'


class EstadoResultadosCierreTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cc = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.z  = Comprobante.objects.create(codigo='zCierre', descripcion='Cierre')

        self.ingreso = Cuenta.objects.create(codigo='4135', descripcion='Ventas',
                                             naturaleza='C', es_detalle=True)
        self.gasto   = Cuenta.objects.create(codigo='5105', descripcion='Gastos',
                                             naturaleza='D', es_detalle=True)

        hoy = datetime.date.today()
        # Movimiento normal: ingreso 1000, gasto 400
        MoviCont.objects.create(cod_comprob=self.cc, num_comprob=1, item_comprob=1,
                                fecha=hoy, cuenta=self.ingreso, vr_debitos=0, vr_creditos=1000)
        MoviCont.objects.create(cod_comprob=self.cc, num_comprob=1, item_comprob=2,
                                fecha=hoy, cuenta=self.gasto, vr_debitos=400, vr_creditos=0)
        # Comprobante de cierre 'z': ingreso adicional 5000 que NO debe contarse al excluir
        MoviCont.objects.create(cod_comprob=self.z, num_comprob=1, item_comprob=1,
                                fecha=hoy, cuenta=self.ingreso, vr_debitos=0, vr_creditos=5000)

        self.rango = {'fecha_desde': f'{hoy.year}-01-01', 'fecha_hasta': str(hoy)}

    def test_sin_parametro_incluye_cierre(self):
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(float(r.data['ingresos']), 6000.0)
        self.assertEqual(float(r.data['gastos']), 400.0)

    def test_excluir_cierre_omite_comprobante_z(self):
        r = self.client.get(ESTADO, {**self.rango, 'excluir_cierre': '1'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(float(r.data['ingresos']), 1000.0)
        self.assertEqual(float(r.data['gastos']), 400.0)
        self.assertEqual(float(r.data['utilidad']), 600.0)


class CumpleanosTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        hoy = datetime.date.today()
        self.dentro = hoy + datetime.timedelta(days=3)
        self.lejos  = hoy + datetime.timedelta(days=40)

    def _tercero(self, cedula, fecha_nac):
        return Tercero.objects.create(cedula=cedula, tipo_persona='N',
                                      nombre1='Ana', apellido1='Lopez',
                                      fecha_nacimiento=fecha_nac)

    def test_lista_solo_proximos_10_dias(self):
        # fecha_nacimiento con año antiguo para conservar mes/día
        self._tercero('1', datetime.date(1990, self.dentro.month, self.dentro.day))
        self._tercero('2', datetime.date(1990, self.lejos.month, self.lejos.day))
        r = self.client.get(CUMPLE, {'dias': 10})
        self.assertEqual(r.status_code, 200)
        cedulas = [x['cedula'] for x in r.data['resultados']]
        self.assertIn('1', cedulas)
        self.assertNotIn('2', cedulas)
        self.assertEqual(r.data['resultados'][0]['dias'], 3)

    def test_ignora_terceros_sin_fecha(self):
        Tercero.objects.create(cedula='3', tipo_persona='N', nombre1='Sin', apellido1='Fecha')
        r = self.client.get(CUMPLE)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['resultados'], [])

    def test_ignora_mayores_de_120(self):
        hoy = datetime.date.today()
        dentro = hoy + datetime.timedelta(days=5)
        self._tercero('120', datetime.date(hoy.year - 119, dentro.month, dentro.day))
        self._tercero('121', datetime.date(hoy.year - 121, dentro.month, dentro.day))
        r = self.client.get(CUMPLE, {'dias': 10})
        self.assertEqual(r.status_code, 200)
        cedulas = [x['cedula'] for x in r.data['resultados']]
        self.assertIn('120', cedulas)
        self.assertNotIn('121', cedulas)

    def test_requiere_autenticacion(self):
        self.client.force_authenticate(None)
        r = self.client.get(CUMPLE)
        self.assertIn(r.status_code, (401, 403))


class EstadoResultadosScopeTest(TestCase):
    """En informes el alcance del rol solo filtra por centro de costo."""

    def setUp(self):
        self.client = APIClient()
        self.cc = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.ce = Comprobante.objects.create(codigo='CE', descripcion='Egreso')
        self.c4135 = Cuenta.objects.create(codigo='4135', descripcion='Ventas', naturaleza='C')
        self.c4175 = Cuenta.objects.create(codigo='4175', descripcion='Servicios', naturaleza='C')
        self.centro1 = CentroCosto.objects.create(codigo='01', descripcion='Uno')
        self.centro2 = CentroCosto.objects.create(codigo='02', descripcion='Dos')

        hoy = datetime.date.today()
        self._mov(self.cc, self.c4135, self.centro1, 1000, hoy)
        self._mov(self.cc, self.c4175, self.centro1, 2000, hoy)
        self._mov(self.ce, self.c4135, self.centro2, 3000, hoy)

        self.rango = {'fecha_desde': f'{hoy.year}-01-01', 'fecha_hasta': str(hoy)}

    def _mov(self, comprobante, cuenta, centro, valor, fecha):
        self._item = getattr(self, '_item', 0) + 1
        MoviCont.objects.create(cod_comprob=comprobante, num_comprob=1,
                                item_comprob=self._item, fecha=fecha, cuenta=cuenta,
                                centro_costo=centro, vr_debitos=0, vr_creditos=valor)

    def _usuario(self, **m2m):
        role = Role.objects.create(NameRole='RolTest')
        for campo, objetos in m2m.items():
            getattr(role, campo).set(objetos)
        user = User.objects.create_user(login='usuario', email='u@erp.local',
                                        password='Test2025*')
        user.role = role
        user.save()
        return user

    def test_sin_alcance_ve_todo(self):
        self.client.force_authenticate(self._usuario())
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(float(r.data['ingresos']), 6000.0)

    def test_alcance_por_cuenta_no_restringe(self):
        self.client.force_authenticate(self._usuario(cuentas=[self.c4135]))
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(float(r.data['ingresos']), 6000.0)

    def test_alcance_por_comprobante_no_restringe(self):
        self.client.force_authenticate(self._usuario(comprobantes=[self.cc]))
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(float(r.data['ingresos']), 6000.0)

    def test_alcance_por_centro_costo(self):
        self.client.force_authenticate(self._usuario(centros_costo=[self.centro2]))
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(float(r.data['ingresos']), 3000.0)

    def test_cc_permitido_aun_con_comprobante_no_permitido(self):
        self.client.force_authenticate(self._usuario(
            centros_costo=[self.centro1], comprobantes=[self.ce]))
        r = self.client.get(ESTADO, self.rango)
        self.assertEqual(float(r.data['ingresos']), 3000.0)

    def test_balance_general_solo_centro_costo(self):
        self.client.force_authenticate(self._usuario(centros_costo=[self.centro2]))
        r = self.client.get(BALANCE_GENERAL, {'fecha_hasta': self.rango['fecha_hasta']})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(float(r.data['ingresos']), 3000.0)

    def test_balance_comprobacion_solo_centro_costo(self):
        self.client.force_authenticate(self._usuario(centros_costo=[self.centro2]))
        r = self.client.get(BALANCE_COMP, self.rango)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(float(r.data['totales']['creditos']), 3000.0)
        self.assertEqual(float(r.data['totales']['saldo']), -3000.0)

    def test_auxiliares_ignora_cuenta_y_comprobante_del_rol(self):
        self.client.force_authenticate(self._usuario(
            centros_costo=[self.centro1],
            cuentas=[self.c4175], comprobantes=[self.ce]))
        r = self.client.get(AUXILIARES, self.rango)
        self.assertEqual(r.status_code, 200)
        comprobantes = [f['cod_comprob']
                        for c in r.data['cuentas'] for f in c['filas']]
        self.assertEqual(comprobantes, ['CC', 'CC'])
        self.assertEqual(r.data['total_creditos'], '3000.00')


class AuxiliaresOrdenTest(TestCase):
    """Orden por encabezados, con dirección independiente en tres niveles."""

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='ordenador', email='orden@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cc = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.ce = Comprobante.objects.create(codigo='CE', descripcion='Egreso')
        self.cuenta = Cuenta.objects.create(
            codigo='1105', descripcion='Caja', naturaleza='D', es_detalle=True)
        self.centro1 = CentroCosto.objects.create(codigo='01', descripcion='Uno')
        self.centro2 = CentroCosto.objects.create(codigo='02', descripcion='Dos')

        self._mov(self.cc, 2, datetime.date(2026, 1, 2),
                  debito=300, doc_ref='b-2', centro=self.centro2)
        self._mov(self.ce, 1, datetime.date(2026, 1, 1),
                  credito=100, doc_ref='C-1', centro=self.centro1)
        self._mov(self.cc, 1, datetime.date(2026, 1, 3),
                  debito=200, doc_ref='a-3', centro=self.centro1)
        self._mov(self.ce, 3, datetime.date(2026, 1, 4),
                  credito=50, doc_ref='d-4', centro=self.centro2)
        self.rango = {'fecha_desde': '2026-01-01', 'fecha_hasta': '2026-12-31'}

    def _mov(self, comprobante, numero, fecha, debito=0, credito=0,
             doc_ref='', centro=None):
        MoviCont.objects.create(
            cod_comprob=comprobante, num_comprob=numero, item_comprob=1,
            fecha=fecha, cuenta=self.cuenta, centro_costo=centro,
            vr_debitos=debito, vr_creditos=credito, doc_ref=doc_ref)

    def _consultar(self, **params):
        r = self.client.get(AUXILIARES, {**self.rango, **params})
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    @staticmethod
    def _docs(data):
        return [f['doc_ref'] for c in data['cuentas'] for f in c['filas']]

    def test_comprobante_ascendente_y_descendente(self):
        ascendente = self._consultar(orden1='cod_comprob', dir1='asc')
        self.assertEqual(self._docs(ascendente), ['b-2', 'a-3', 'C-1', 'd-4'])
        descendente = self._consultar(orden1='cod_comprob', dir1='desc')
        self.assertEqual(self._docs(descendente), ['C-1', 'd-4', 'b-2', 'a-3'])

    def test_numero_descendente(self):
        data = self._consultar(orden1='num_comprob', dir1='desc')
        self.assertEqual(self._docs(data), ['d-4', 'b-2', 'C-1', 'a-3'])

    def test_doc_ref_no_distingue_mayusculas_y_permite_descendente(self):
        ascendente = self._consultar(orden1='doc_ref', dir1='asc')
        self.assertEqual(self._docs(ascendente), ['a-3', 'b-2', 'C-1', 'd-4'])
        descendente = self._consultar(orden1='doc_ref', dir1='desc')
        self.assertEqual(self._docs(descendente), ['d-4', 'C-1', 'b-2', 'a-3'])

    def test_debito_descendente_recalcula_el_saldo_en_ese_orden(self):
        data = self._consultar(orden1='debito', dir1='desc')
        filas = data['cuentas'][0]['filas']
        self.assertEqual(self._docs(data), ['b-2', 'a-3', 'C-1', 'd-4'])
        self.assertEqual([f['saldo'] for f in filas],
                         ['300.00', '500.00', '400.00', '350.00'])

    def test_credito_ascendente_y_descendente(self):
        ascendente = self._consultar(orden1='credito', dir1='asc')
        self.assertEqual(self._docs(ascendente), ['b-2', 'a-3', 'd-4', 'C-1'])
        descendente = self._consultar(orden1='credito', dir1='desc')
        self.assertEqual(self._docs(descendente), ['C-1', 'd-4', 'b-2', 'a-3'])

    def test_tres_niveles_con_direcciones_independientes(self):
        data = self._consultar(
            orden1='cod_comprob', dir1='asc',
            orden2='debito', dir2='desc',
            orden3='doc_ref', dir3='desc')
        self.assertEqual(self._docs(data), ['b-2', 'a-3', 'd-4', 'C-1'])

    def test_direccion_invalida_usa_ascendente(self):
        data = self._consultar(orden1='doc_ref', dir1='invalida')
        self.assertEqual(self._docs(data), ['a-3', 'b-2', 'C-1', 'd-4'])
