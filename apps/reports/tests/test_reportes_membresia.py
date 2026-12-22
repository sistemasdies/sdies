"""Pruebas de los reportes HTML de fichas y equipos de trabajo."""
import datetime

from django.conf import settings
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounting.models import Tercero
from apps.congregacion.models import Congregacion
from apps.membresia.models import AreaTrabajo, Cargo, EquipoTrabajo, Membresia
from apps.users.models import Role, User

FICHAS_URL = '/api/reports/fichas-membresia/'
FICHA_URL = '/api/reports/ficha-membresia/'
EQUIPOS_URL = '/api/reports/equipos-trabajo/'


MIDDLEWARE_SIN_TOOLBAR = [
    middleware for middleware in settings.MIDDLEWARE
    if middleware != 'debug_toolbar.middleware.DebugToolbarMiddleware'
]


@override_settings(MIDDLEWARE=MIDDLEWARE_SIN_TOOLBAR)
class ReportesMembresiaBase(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='root', email='root@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.c1 = Congregacion.objects.create(codigo='C001', nombre='Central')
        self.c2 = Congregacion.objects.create(codigo='C002', nombre='Betel')
        self.c3 = Congregacion.objects.create(codigo='C003', nombre='Vacía')
        self.ana = self._miembro(
            '1001', 'Ana', 'Perez', self.c1, sw_bautizado=True)
        self.bruno = self._miembro(
            '1002', 'Bruno', 'Alvarez', self.c2, estado_id='2',
            sw_promesado=True, activo=False)
        self.carla = self._miembro(
            '1003', 'Carla', 'Perez', self.c1,
            sw_bautizado=True, sw_promesado=True)

    def _miembro(self, cedula, nombre, apellido, congregacion, **kwargs):
        tercero = Tercero.objects.create(
            cedula=cedula, tipo_persona='N', nombre1=nombre, apellido1=apellido)
        return Membresia.objects.create(
            tercero=tercero, congregacion=congregacion, **kwargs)

    def _usuario_con_alcance(self, *congregaciones):
        role = Role.objects.create(NameRole='Alcance reportes')
        role.congregaciones.set(congregaciones)
        user = User.objects.create_user(
            login='limitado', email='limitado@erp.local', password='Test2025*')
        user.role = role
        user.save()
        return user

    def _html(self, url, params=None):
        response = self.client.get(url, params)
        self.assertEqual(response.status_code, 200, getattr(response, 'data', response.content))
        self.assertIn('text/html', response['Content-Type'])
        self.assertIn('charset=utf-8', response['Content-Type'])
        return response.content.decode('utf-8')


class FichasMembresiaReporteTest(ReportesMembresiaBase):

    def test_aplica_todos_los_filtros_principales(self):
        html = self._html(FICHAS_URL, {
            'estado': '1',
            'sw_bautizado': 'true',
            'sw_promesado': 'true',
            'congregacion': 'C001',
            'activo': 'true',
        })
        self.assertEqual(html.count('<article class="ficha-membresia">'), 1)
        self.assertIn('Carla Perez', html)
        self.assertNotIn('Ana Perez', html)
        self.assertNotIn('Bruno Alvarez', html)

    def test_busca_ordena_y_no_pagina(self):
        html = self._html(FICHAS_URL, {
            'ordering': '-tercero__nombre1',
            'page_size': '1',
            'page': '1',
        })
        self.assertEqual(html.count('<article class="ficha-membresia">'), 3)
        self.assertLess(html.index('Carla Perez'), html.index('Bruno Alvarez'))
        self.assertLess(html.index('Bruno Alvarez'), html.index('Ana Perez'))
        self.assertIn('page-break-before: always', html)
        self.assertIn('window.print()', html)

        html = self._html(FICHAS_URL, {'search': 'Ana'})
        self.assertEqual(html.count('<article class="ficha-membresia">'), 1)
        self.assertIn('Ana Perez', html)
        self.assertNotIn('Carla Perez', html)

    def test_sin_resultados_devuelve_mensaje_claro(self):
        html = self._html(FICHAS_URL, {'search': 'No existe'})
        self.assertIn('No se encontraron membresías con los filtros seleccionados.', html)
        self.assertNotIn('<article class="ficha-membresia">', html)

    def test_conserva_el_endpoint_de_ficha_individual(self):
        html = self._html(FICHA_URL, {'id': str(self.ana.id)})
        self.assertIn('Ana Perez', html)
        self.assertIn('<title>Ficha de Membresía</title>', html)
        self.assertIn('window.print()', html)
        self.assertNotIn('<article class="ficha-membresia">', html)

    def test_respeta_el_alcance_de_congregaciones(self):
        self.client.force_authenticate(self._usuario_con_alcance(self.c1))
        html = self._html(FICHAS_URL)
        self.assertEqual(html.count('<article class="ficha-membresia">'), 2)
        self.assertIn('Ana Perez', html)
        self.assertIn('Carla Perez', html)
        self.assertNotIn('Bruno Alvarez', html)


class EquiposTrabajoReporteTest(ReportesMembresiaBase):

    def setUp(self):
        super().setUp()
        self.alabanza = AreaTrabajo.objects.create(
            codigo_area='A01', nombre_area='Alabanza')
        self.escuela = AreaTrabajo.objects.create(
            codigo_area='A02', nombre_area='Escuela')
        self.director = Cargo.objects.create(codigo_cargo='01', nombre_cargo='Director')
        self.secretario = Cargo.objects.create(codigo_cargo='02', nombre_cargo='Secretario')

    def _equipo(self, congregacion=None, area=None, cargo=None, responsable=None,
                desde=datetime.date(2026, 1, 1), hasta=None, comentarios=''):
        return EquipoTrabajo.objects.create(
            congregacion=congregacion or self.c1,
            area_trabajo=area or self.alabanza,
            cargo=cargo or self.director,
            responsable=responsable or self.ana,
            vigencia_desde=desde,
            vigencia_hasta=hasta,
            comentarios=comentarios,
        )

    def test_agrega_por_congregacion_y_area_con_titulo_y_comentarios(self):
        self._equipo(cargo=self.secretario, responsable=self.ana,
                     hasta=datetime.date(2026, 12, 31), comentarios='Ensayo mensual')
        self._equipo(cargo=self.director, responsable=self.bruno)
        self._equipo(area=self.escuela, responsable=self.carla, desde=None)
        self._equipo(congregacion=self.c2, responsable=self.carla)

        html = self._html(EQUIPOS_URL, {
            'congregacion': ['C001,C002', 'C003'],
            'anio': '2026',
        })
        titulo = 'Directivas de trabajo del Año 2026'
        self.assertEqual(html.count(f'<h1>{titulo}</h1>'), 3)
        self.assertEqual(html.count('<span class="periodo">(2026-01-01 — 2026-12-31)</span>'), 3)
        self.assertIn('C001 — Central', html)
        self.assertIn('C002 — Betel', html)
        self.assertIn('C003 — Vacía', html)
        self.assertIn('No hay directivas ni equipos de trabajo vigentes', html)
        self.assertIn('<h2>Alabanza <span class="codigo">(A01)</span></h2>', html)
        self.assertIn('<h2>Escuela <span class="codigo">(A02)</span></h2>', html)
        self.assertIn('<div class="comentarios">Ensayo mensual</div>', html)
        self.assertNotIn('Cargo:</span>', html)
        self.assertNotIn('Responsable:</span>', html)
        self.assertIn('window.print()', html)
        self.assertLess(html.index('C001 — Central'), html.index('C002 — Betel'))
        self.assertLess(html.index('C002 — Betel'), html.index('C003 — Vacía'))
        self.assertLess(html.index('<div class="cargo">Director</div>'),
                        html.index('<div class="cargo">Secretario</div>'))

    def test_filtra_vigencias_por_solapamiento_con_el_anio(self):
        self._equipo(desde=datetime.date(2025, 1, 1),
                     hasta=datetime.date(2025, 12, 31), comentarios='VENCIDO')
        self._equipo(desde=datetime.date(2027, 1, 1), comentarios='FUTURO')
        self._equipo(desde=datetime.date(2025, 1, 1),
                     hasta=datetime.date(2026, 1, 1), comentarios='LIMITE_INICIO')
        self._equipo(desde=datetime.date(2026, 12, 31), comentarios='LIMITE_FIN')
        self._equipo(desde=None, hasta=None, comentarios='SIN_VIGENCIAS')
        self._equipo(desde=datetime.date(1900, 1, 1), comentarios='DESDE_1900')

        html = self._html(EQUIPOS_URL, {'congregacion': 'C001', 'anio': '2026'})
        for comentario in ('LIMITE_INICIO', 'LIMITE_FIN', 'SIN_VIGENCIAS', 'DESDE_1900'):
            self.assertIn(comentario, html)
        self.assertNotIn('VENCIDO', html)
        self.assertNotIn('FUTURO', html)

    def test_excluye_areas_que_solo_tienen_registros_fuera_del_anio(self):
        historia = AreaTrabajo.objects.create(codigo_area='A03', nombre_area='Historia')
        self._equipo(area=historia, desde=datetime.date(2020, 1, 1),
                     hasta=datetime.date(2020, 12, 31))
        html = self._html(EQUIPOS_URL, {'congregacion': 'C001', 'anio': '2026'})
        self.assertNotIn('Historia', html)
        self.assertIn('No hay directivas ni equipos de trabajo vigentes', html)

    def test_valida_parametros_obligatorios_anio_y_congregaciones(self):
        casos = [
            {'anio': '2026'},
            {'congregacion': ',,', 'anio': '2026'},
            {'congregacion': 'C001'},
            {'congregacion': 'C001', 'anio': 'abcd'},
            {'congregacion': 'C001', 'anio': '26'},
            {'congregacion': 'C001', 'anio': '1899'},
            {'congregacion': 'C001', 'anio': '2101'},
            {'congregacion': 'C999', 'anio': '2026'},
        ]
        for params in casos:
            with self.subTest(params=params):
                response = self.client.get(EQUIPOS_URL, params)
                self.assertEqual(response.status_code, 400)

    def test_no_permite_seleccionar_congregaciones_fuera_del_alcance(self):
        self.client.force_authenticate(self._usuario_con_alcance(self.c1))
        response = self.client.get(EQUIPOS_URL, {
            'congregacion': 'C001,C002', 'anio': '2026',
        })
        self.assertEqual(response.status_code, 403)

        html = self._html(EQUIPOS_URL, {'congregacion': 'C001', 'anio': '2026'})
        self.assertIn('C001 — Central', html)
        self.assertNotIn('C002 — Betel', html)


@override_settings(MIDDLEWARE=MIDDLEWARE_SIN_TOOLBAR)
class ReportesHtmlAutenticacionTest(TestCase):

    def test_ambos_reportes_requieren_autenticacion(self):
        client = APIClient()
        for url in (FICHAS_URL, EQUIPOS_URL):
            with self.subTest(url=url):
                self.assertIn(client.get(url).status_code, (401, 403))
