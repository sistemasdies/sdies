"""Tests de los filtros numericos de debito/credito en Movimientos Contables.

Los rangos «desde/hasta» se aplican al TOTAL del movimiento (suma de renglones)
que es lo que muestra la tabla, no a cada linea individual.
"""
import datetime
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Comprobante, Cuenta, CentroCosto, MoviCont, Tercero
from apps.users.models import User

LISTADO = '/api/movicont/'


class FiltrosMontosMoviContTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.comprobante = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        self.cuenta = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general', es_detalle=True, is_active=True)
        self.centro = CentroCosto.objects.create(codigo='01', descripcion='Principal')
        self.tercero = Tercero.objects.create(
            cedula='1001', tipo_persona='N', nombre1='Ana', apellido1='Lopez')

        # Asiento 1: dos lineas de 60 (total debito 120), sin linea >= 100
        self._lineas(1, [(Decimal('60.00'), Decimal('0.00')),
                         (Decimal('60.00'), Decimal('120.00'))])
        # Asiento 2: una linea de 100.50
        self._lineas(2, [(Decimal('100.50'), Decimal('100.50'))])
        # Asiento 3: total 50
        self._lineas(3, [(Decimal('30.00'), Decimal('0.00')),
                         (Decimal('20.00'), Decimal('50.00'))])

    def _lineas(self, num, pares):
        for item, (deb, cre) in enumerate(pares, start=1):
            MoviCont.objects.create(
                cod_comprob=self.comprobante, num_comprob=num, item_comprob=item,
                cuenta=self.cuenta, centro_costo=self.centro, cedula=self.tercero,
                doc_ref='', doc_soporte='', observacion='',
                vr_debitos=deb, vr_creditos=cre, fecha=datetime.date(2026, 3, 10))

    def _nums(self, params):
        r = self.client.get(LISTADO, params)
        self.assertEqual(r.status_code, 200, r.data)
        return sorted(x['num_comprob'] for x in r.data['results'])

    def test_debito_desde_compara_con_total_del_asiento(self):
        self.assertEqual(self._nums({'vr_debitos_min': '100'}), [1, 2])

    def test_debito_rango_con_decimales(self):
        self.assertEqual(self._nums({'vr_debitos_min': '100.50',
                                     'vr_debitos_max': '100.50'}), [2])

    def test_debito_hasta_compara_con_total(self):
        self.assertEqual(self._nums({'vr_debitos_max': '50'}), [3])

    def test_credito_desde_y_hasta_comparan_con_total(self):
        self.assertEqual(self._nums({'vr_creditos_min': '120'}), [1])
        self.assertEqual(self._nums({'vr_creditos_min': '50',
                                     'vr_creditos_max': '100.50'}), [2, 3])

    def test_combina_filtros_de_total_y_de_linea(self):
        self.assertEqual(self._nums({'vr_debitos_min': '100',
                                     'cuenta': '110505'}), [1, 2])
        self.assertEqual(self._nums({'vr_debitos_min': '100',
                                     'comprobante': 'CC',
                                     'vr_creditos_max': '100.50'}), [2])


class PaginacionMoviContTest(TestCase):
    """La paginación y el orden se calculan sobre movimientos agrupados,
    pero la agregación pesada solo se ejecuta sobre la página solicitada."""

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        comp = Comprobante.objects.create(codigo='CC', descripcion='Contabilidad')
        cta1 = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general', es_detalle=True, is_active=True)
        cta2 = Cuenta.objects.create(
            codigo='110510', descripcion='Bancos', es_detalle=True, is_active=True)
        cc = CentroCosto.objects.create(codigo='01', descripcion='Principal')
        ter = Tercero.objects.create(
            cedula='1001', tipo_persona='N', nombre1='Ana', apellido1='Lopez')

        # 6 asientos en fechas distintas; totals de débito 10..60
        for num in range(1, 7):
            fecha = datetime.date(2026, 3, 1 + num)
            total = Decimal(num * 10)
            MoviCont.objects.create(
                cod_comprob=comp, num_comprob=num, item_comprob=1,
                cuenta=cta1, centro_costo=cc, cedula=ter,
                doc_ref='', doc_soporte='', observacion=f'Obs {num}',
                vr_debitos=total, vr_creditos=Decimal('0'), fecha=fecha)
            MoviCont.objects.create(
                cod_comprob=comp, num_comprob=num, item_comprob=2,
                cuenta=cta2, centro_costo=cc, cedula=ter,
                doc_ref='', doc_soporte='', observacion=f'Obs {num}',
                vr_debitos=Decimal('0'), vr_creditos=total, fecha=fecha)

    def _get(self, params):
        r = self.client.get(LISTADO, params)
        self.assertEqual(r.status_code, 200, r.data)
        return r.data

    def test_primera_pagina_mas_reciente_y_agregacion_completa(self):
        data = self._get({'page_size': 2})
        self.assertEqual(data['count'], 6)
        self.assertEqual(data['total_pages'], 3)
        self.assertIsNone(data['previous'])
        self.assertIsNotNone(data['next'])
        self.assertEqual([x['num_comprob'] for x in data['results']], [6, 5])
        fila = data['results'][0]
        self.assertEqual(Decimal(fila['total_debitos']), Decimal('60.00'))
        self.assertEqual(Decimal(fila['total_creditos']), Decimal('60.00'))
        self.assertEqual(fila['num_lineas'], 2)
        self.assertEqual(fila['cuenta1'], '110505')
        self.assertEqual(fila['cuenta2'], '110510')
        self.assertEqual(fila['observacion1'], 'Obs 6')
        self.assertTrue(fila['editable'])

    def test_ultima_pagina(self):
        data = self._get({'page_size': 2, 'page': 3})
        self.assertEqual([x['num_comprob'] for x in data['results']], [2, 1])
        self.assertIsNone(data['next'])
        self.assertIsNotNone(data['previous'])

    def test_orden_por_total_con_filtro_de_monto(self):
        data = self._get({'page_size': 2, 'orden': '-total_debitos',
                          'vr_debitos_min': '20', 'vr_debitos_max': '50'})
        self.assertEqual(data['count'], 4)
        self.assertEqual(data['total_pages'], 2)
        self.assertEqual([x['num_comprob'] for x in data['results']], [5, 4])
        data2 = self._get({'page_size': 2, 'page': 2, 'orden': '-total_debitos',
                           'vr_debitos_min': '20', 'vr_debitos_max': '50'})
        self.assertEqual([x['num_comprob'] for x in data2['results']], [3, 2])
