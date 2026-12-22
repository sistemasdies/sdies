"""Pruebas del servicio de generación de recurrencias de agenda."""
from datetime import date
from unittest.mock import patch

from django.test import SimpleTestCase

from apps.agenda.services import generar_fechas_recurrencia


class TestRecurrenciaNSemana(SimpleTestCase):

    @staticmethod
    def generar(inicio, ordinales, fin):
        return generar_fechas_recurrencia(inicio, {
            'tipo': 'nsemana',
            'dia_semana': 0,  # lunes
            'ordinales': ordinales,
            'fin': fin,
        })

    def test_quinto_literal_omite_meses_sin_quinto(self):
        fechas = self.generar(
            date(2024, 1, 1), [5], {'tipo': 'ocurrencias', 'n': 2})

        self.assertEqual(fechas, [date(2024, 1, 29), date(2024, 4, 29)])

    def test_quinto_ausente_no_significa_ultimo(self):
        fechas = self.generar(
            date(2024, 2, 1), ['5'], {'tipo': 'fecha', 'hasta': '2024-03-31'})

        self.assertEqual(fechas, [])

    def test_ultimo_puede_ser_el_cuarto(self):
        fechas = self.generar(
            date(2024, 2, 1), ['ultimo'], {'tipo': 'ocurrencias', 'n': 1})

        self.assertEqual(fechas, [date(2024, 2, 26)])

    def test_ultimo_puede_ser_el_quinto(self):
        fechas = self.generar(
            date(2024, 1, 1), ['ultimo'], {'tipo': 'ocurrencias', 'n': 1})

        self.assertEqual(fechas, [date(2024, 1, 29)])

    def test_ordinales_mezclados_ordenados_y_sin_duplicados(self):
        fechas = self.generar(
            date(2024, 1, 1),
            ['ultimo', '2', 3, 5, '2', 'ultimo', 0, 6, 'invalido'],
            {'tipo': 'fecha', 'hasta': '2024-01-31'},
        )

        self.assertEqual(fechas, [
            date(2024, 1, 8), date(2024, 1, 15), date(2024, 1, 29),
        ])

    def test_respeta_fin_por_fecha(self):
        fechas = self.generar(
            date(2023, 12, 31), [1, 'ultimo'],
            {'tipo': 'fecha', 'hasta': '2024-02-29'},
        )

        self.assertEqual(fechas, [
            date(2024, 1, 1), date(2024, 1, 29),
            date(2024, 2, 5), date(2024, 2, 26),
        ])

    @patch('apps.agenda.services.MAX_OCURRENCIAS', 2)
    def test_respeta_max_ocurrencias(self):
        fechas = self.generar(
            date(2023, 12, 31), [1, 'ultimo'],
            {'tipo': 'ocurrencias', 'n': 10},
        )

        self.assertEqual(fechas, [date(2024, 1, 1), date(2024, 1, 29)])


class TestRecurrenciaCada(SimpleTestCase):

    @staticmethod
    def generar(inicio, n, unidad, fin=None):
        spec = {'tipo': 'cada', 'cada_n': n, 'cada_unidad': unidad}
        if fin is not None:
            spec['fin'] = fin
        return generar_fechas_recurrencia(inicio, spec)

    def test_cada_n_dias(self):
        fechas = self.generar(
            date(2024, 1, 10), 3, 'dias', {'tipo': 'ocurrencias', 'n': 4})

        self.assertEqual(fechas, [
            date(2024, 1, 13), date(2024, 1, 16),
            date(2024, 1, 19), date(2024, 1, 22),
        ])

    def test_cada_n_semanas(self):
        fechas = self.generar(
            date(2024, 1, 31), 2, 'semanas', {'tipo': 'ocurrencias', 'n': 3})

        self.assertEqual(fechas, [
            date(2024, 2, 14), date(2024, 2, 28), date(2024, 3, 13),
        ])

    def test_cada_mes_recorta_y_conserva_el_dia_original(self):
        fechas = self.generar(
            date(2024, 1, 31), 1, 'meses', {'tipo': 'ocurrencias', 'n': 4})

        self.assertEqual(fechas, [
            date(2024, 2, 29), date(2024, 3, 31),
            date(2024, 4, 30), date(2024, 5, 31),
        ])

    def test_cada_varios_meses(self):
        fechas = self.generar(
            date(2024, 1, 31), '2', 'meses', {'tipo': 'ocurrencias', 'n': 3})

        self.assertEqual(fechas, [
            date(2024, 3, 31), date(2024, 5, 31), date(2024, 7, 31),
        ])

    def test_respeta_fin_por_fecha_inclusive(self):
        fechas = self.generar(
            date(2024, 1, 1), 7, 'dias', {'tipo': 'fecha', 'hasta': '2024-01-22'})

        self.assertEqual(fechas, [
            date(2024, 1, 8), date(2024, 1, 15), date(2024, 1, 22),
        ])

    def test_tiene_un_fin_por_ocurrencias_por_defecto(self):
        fechas = self.generar(date(2024, 1, 1), 1, 'dias')

        self.assertEqual(len(fechas), 30)
        self.assertEqual(fechas[0], date(2024, 1, 2))
        self.assertEqual(fechas[-1], date(2024, 1, 31))

    def test_unidad_invalida_no_genera_fechas(self):
        for unidad in ('dia', 'semana', 'mes', 'años', 'DIAS', '', None):
            with self.subTest(unidad=unidad):
                self.assertEqual(self.generar(date(2024, 1, 1), 1, unidad), [])

    def test_numero_invalido_no_genera_fechas(self):
        for numero in (None, '', 'abc', 0, '0', -1, 1.5, True):
            with self.subTest(numero=numero):
                self.assertEqual(self.generar(date(2024, 1, 1), numero, 'dias'), [])

    @patch('apps.agenda.services.MAX_OCURRENCIAS', 2)
    def test_respeta_max_ocurrencias(self):
        fechas = self.generar(
            date(2024, 1, 1), 1, 'semanas', {'tipo': 'ocurrencias', 'n': 10})

        self.assertEqual(fechas, [date(2024, 1, 8), date(2024, 1, 15)])
