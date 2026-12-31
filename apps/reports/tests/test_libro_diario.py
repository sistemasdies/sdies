"""Tests del reporte Libro Diario (detalle ordenable + resumen con saldo anterior)."""
import datetime
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Cuenta, CentroCosto, Comprobante, MoviCont, Tercero
from apps.users.models import Role, User

LIBRO = '/api/reports/libro-diario/'


class LibroDiarioTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cc = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.ce = Comprobante.objects.create(codigo='CE', descripcion='Egresos')
        self.cta_acti = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general', naturaleza='D', es_detalle=True)
        self.cta_ingr = Cuenta.objects.create(
            codigo='4135', descripcion='Ventas', naturaleza='C', es_detalle=True)
        self.cc01 = CentroCosto.objects.create(codigo='01', descripcion='Principal')
        self.cc02 = CentroCosto.objects.create(codigo='02', descripcion='Secundario')
        self.ter = Tercero.objects.create(
            cedula='1001', tipo_persona='N', nombre1='Ana', apellido1='Lopez')

        self._fila(self.cc, 1, 1, datetime.date(2026, 2, 1), self.cta_acti,
                   Decimal('100.00'), Decimal('0'), self.cc01)
        self._fila(self.cc, 1, 2, datetime.date(2026, 2, 1), self.cta_ingr,
                   Decimal('0'), Decimal('100.00'), self.cc01)
        # Rango principal: enero-febrero
        self._fila(self.cc, 2, 1, datetime.date(2026, 2, 10), self.cta_acti,
                   Decimal('50.00'), Decimal('0'), self.cc01)
        self._fila(self.cc, 2, 2, datetime.date(2026, 2, 10), self.cta_ingr,
                   Decimal('0'), Decimal('50.00'), self.cc01)
        self._fila(self.ce, 3, 1, datetime.date(2026, 2, 15), self.cta_acti,
                   Decimal('0'), Decimal('30.00'), self.cc02)

    def _fila(self, comp, num, item, fecha, cuenta, deb, cre, centro):
        return MoviCont.objects.create(
            cod_comprob=comp, num_comprob=num, item_comprob=item, fecha=fecha,
            cuenta=cuenta, centro_costo=centro, cedula=self.ter,
            doc_ref=f'DR{num}-{item}', doc_soporte='', observacion=f'Obs {num}-{item}',
            vr_debitos=deb, vr_creditos=cre)

    def _get(self, params):
        r = self.client.get(LIBRO, params)
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    def test_columnas_y_filtro_de_fechas(self):
        d = self._get({'fecha_desde': '2026-02-05', 'fecha_hasta': '2026-02-28'})
        self.assertEqual(len(d['filas']), 3)
        f = d['filas'][0]
        self.assertEqual(set(f) & {'fecha', 'cod_comprob', 'num_comprob', 'item_comprob',
                                   'cuenta', 'centro_costo', 'doc_ref', 'tercero_nombre',
                                   'descripcion', 'debito', 'credito'},
                         {'fecha', 'cod_comprob', 'num_comprob', 'item_comprob',
                          'cuenta', 'centro_costo', 'doc_ref', 'tercero_nombre',
                          'descripcion', 'debito', 'credito'})
        self.assertEqual(f['fecha'], '2026-02-10')
        self.assertEqual(f['doc_ref'], 'DR2-1')
        self.assertEqual(f['tercero_nombre'], 'Lopez Ana')
        self.assertEqual(d['total_debitos'], '50.00')
        self.assertEqual(d['total_creditos'], '80.00')

    def test_filtros_por_comprobante_y_centro_de_costo(self):
        d = self._get({'fecha_desde': '2026-02-01', 'comprobante': 'CE'})
        self.assertEqual(len(d['filas']), 1)
        self.assertEqual(d['filas'][0]['cod_comprob'], 'CE')
        d = self._get({'fecha_desde': '2026-02-01', 'centro_costo': '01'})
        self.assertEqual(len(d['filas']), 4)

    def test_resumen_agrupa_por_cuenta_y_centro_de_costo(self):
        d = self._get({'fecha_desde': '2026-02-05', 'fecha_hasta': '2026-02-28'})
        res = {(r['cuenta'], r['centro_costo']): r for r in d['resumen']}
        self.assertEqual(len(res), 3)
        self.assertEqual(res[('110505', '01')]['total_debitos'], '50.00')
        self.assertEqual(res[('110505', '01')]['saldo'], '50.00')
        self.assertEqual(res[('110505', '01')]['saldo_inicial'], '0.00')
        self.assertEqual(res[('110505', '02')]['total_creditos'], '30.00')
        self.assertEqual(res[('110505', '02')]['saldo'], '-30.00')
        # Ingreso 4135 (naturaleza crédito): 50 crédito − 0 débito = +50
        self.assertEqual(res[('4135', '01')]['saldo'], '50.00')

    def test_resumen_con_saldo_anterior_y_naturaleza(self):
        d = self._get({'fecha_desde': '2026-02-05', 'fecha_hasta': '2026-02-28',
                       'con_saldo_anterior': 'si'})
        res = {(r['cuenta'], r['centro_costo']): r for r in d['resumen']}
        self.assertEqual(res[('110505', '01')]['saldo_inicial'], '100.00')
        self.assertEqual(res[('110505', '01')]['saldo'], '150.00')
        self.assertEqual(res[('4135', '01')]['saldo_inicial'], '100.00')
        self.assertEqual(res[('4135', '01')]['saldo'], '150.00')
        self.assertEqual(res[('110505', '02')]['saldo_inicial'], '0.00')
        self.assertEqual(res[('110505', '02')]['saldo'], '-30.00')

    def test_saldo_anterior_respeta_filtros(self):
        d = self._get({'fecha_desde': '2026-02-05', 'centro_costo': '02',
                       'con_saldo_anterior': 'si'})
        res = {(r['cuenta'], r['centro_costo']): r for r in d['resumen']}
        # El saldo anterior del CC01 no debe filtrarse al grupo CC02
        self.assertEqual(res[('110505', '02')]['saldo_inicial'], '0.00')
        self.assertEqual(res[('110505', '02')]['saldo'], '-30.00')

    def test_orden_por_columna_asc_y_desc(self):
        asc = self._get({'fecha_desde': '2026-02-01', 'orden': 'debito', 'dir': 'asc'})
        self.assertEqual([f['debito'] for f in asc['filas']],
                         ['0.00', '0.00', '0.00', '50.00', '100.00'])
        desc = self._get({'fecha_desde': '2026-02-01', 'orden': 'debito', 'dir': 'desc'})
        self.assertEqual([f['debito'] for f in desc['filas']],
                         ['100.00', '50.00', '0.00', '0.00', '0.00'])
        centros = self._get({'fecha_desde': '2026-02-01', 'orden': 'centro_costo', 'dir': 'desc'})
        self.assertEqual([f['centro_costo'] for f in centros['filas']],
                         ['02', '01', '01', '01', '01'])

    def test_alcance_por_centro_de_costo_del_rol(self):
        role = Role.objects.create(NameRole='RolCentro')
        role.centros_costo.set([self.cc01])
        user = User.objects.create_user(login='usr', email='u@erp.local',
                                        password='Test2025*')
        user.role = role
        user.save()
        self.client.force_authenticate(user)
        d = self._get({'fecha_desde': '2026-02-01'})
        self.assertEqual(len(d['filas']), 4)
        self.assertEqual(d['total_creditos'], '150.00')
