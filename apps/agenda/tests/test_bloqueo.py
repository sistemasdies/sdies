"""Tests del campo SwBloqueado y las reglas de bloqueo de eventos."""
from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from apps.agenda.models import Evento, TipoEvento
from apps.congregacion.models import Congregacion
from apps.membresia.models import AreaTrabajo
from apps.users.models import Permission, Role, User

EVENTOS = '/api/agenda/eventos/'


def perm(code):
    module, _ = code.split('.', 1)
    obj, _ = Permission.objects.get_or_create(code=code, defaults={'name': code, 'module': module})
    return obj


class EventoBloqueadoTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.tipo = TipoEvento.objects.create(nombre='Culto')
        self.area = AreaTrabajo.objects.create(codigo_area='A01', nombre_area='Alabanza')
        self.cong = Congregacion.objects.create(codigo='C001', nombre='Central')

        self.permisos = {
            c: perm(c) for c in (
                'agenda.acceder', 'agenda.agregar', 'agenda.editar',
                'agenda.borrar', 'agenda.cambiar_fecha',
            )
        }
        self.rol_lector = Role.objects.create(NameRole='Lector')
        self.rol_lector.permissions.set([self.permisos['agenda.acceder'], self.permisos['agenda.agregar']])
        self.rol_editor = Role.objects.create(NameRole='Editor')
        self.rol_editor.permissions.set(self.permisos.values())
        self.rol_admin = Role.objects.create(NameRole='Administrador')
        self.rol_admin.permissions.set([self.permisos['agenda.acceder']])

        self.lector = User.objects.create_user(
            login='lector', email='lector@erp.local', password='Test2025*', role=self.rol_lector)
        self.editor = User.objects.create_user(
            login='editor', email='editor@erp.local', password='Test2025*', role=self.rol_editor)
        self.admin = User.objects.create_user(
            login='admin', email='admin@erp.local', password='Test2025*', role=self.rol_admin)

        self.datos = {
            'fecha': '2026-05-10', 'hora': '09:00', 'tipo_evento': str(self.tipo.id),
            'area': 'A01', 'congregacion': 'C001', 'descripcion': 'Culto',
        }

    def _crear(self, **extra):
        datos = dict(
            fecha=date(2026, 5, 10), hora='09:00',
            tipo_evento=self.tipo, area=self.area, congregacion=self.cong,
            descripcion='Culto')
        datos.update(extra)
        return Evento.objects.create(**datos)

    def test_campo_por_defecto_false_y_expuesto_en_api(self):
        self.client.force_authenticate(self.lector)
        r = self.client.post(EVENTOS, {**self.datos, 'hora': '09:00:00'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertFalse(r.data['SwBloqueado'])
        self.assertFalse(Evento.objects.get(pk=r.data['id']).SwBloqueado)

    def test_solo_edicion_puede_crear_evento_bloqueado(self):
        self.client.force_authenticate(self.lector)
        r = self.client.post(EVENTOS, {**self.datos, 'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 403)

        self.client.force_authenticate(self.editor)
        r = self.client.post(EVENTOS, {**self.datos, 'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertTrue(r.data['SwBloqueado'])

    def test_bloqueado_no_permite_editar_pero_si_desbloquear(self):
        ev = self._crear(SwBloqueado=True)
        self.client.force_authenticate(self.editor)

        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'descripcion': 'Otro'}, format='json')
        self.assertEqual(r.status_code, 403)
        ev.refresh_from_db()
        self.assertEqual(ev.descripcion, 'Culto')

        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'SwBloqueado': False}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(r.data['SwBloqueado'])

        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'descripcion': 'Otro'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)

    def test_sin_permiso_edicion_no_puede_cambiar_bloqueo(self):
        ev = self._crear(SwBloqueado=True)
        self.client.force_authenticate(self.lector)
        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'SwBloqueado': False}, format='json')
        self.assertEqual(r.status_code, 403)
        ev.refresh_from_db()
        self.assertTrue(ev.SwBloqueado)

    def test_rol_administrador_puede_cambiar_bloqueo_incluso_asumiendo_otro_rol(self):
        ev = self._crear(SwBloqueado=True)
        self.admin.rol_efectivo = self.rol_lector
        self.client.force_authenticate(self.admin)
        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'SwBloqueado': False}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertFalse(r.data['SwBloqueado'])

        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(r.data['SwBloqueado'])

        # Con el rol asumido tampoco puede editar otros campos del evento bloqueado.
        r = self.client.patch(f'{EVENTOS}{ev.id}/', {'descripcion': 'Otro'}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_bloqueado_impide_mover_duplicar_y_borrar(self):
        ev = self._crear(SwBloqueado=True)
        self.client.force_authenticate(self.editor)

        self.assertEqual(self.client.post(f'{EVENTOS}{ev.id}/mover/',
                                          {'fecha': '2026-05-11'}, format='json').status_code, 403)
        self.assertEqual(self.client.post(f'{EVENTOS}{ev.id}/duplicar/',
                                          {'fechas': ['2026-05-12']}, format='json').status_code, 403)
        self.assertEqual(self.client.delete(f'{EVENTOS}{ev.id}/').status_code, 403)

    def test_recolorear_omite_eventos_bloqueados(self):
        self._crear(SwBloqueado=True)
        self._crear(SwBloqueado=False)
        self.client.force_authenticate(self.editor)

        r = self.client.post(f'{EVENTOS}recolorear/',
                             {'tipo_evento': [str(self.tipo.id)], 'color': '#ff0000'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['actualizados'], 1)
        self.assertEqual(Evento.objects.filter(SwBloqueado=True).first().color, '#0d6efd')
        self.assertEqual(Evento.objects.filter(SwBloqueado=False).first().color, '#ff0000')

    def test_recurrencia_y_duplicar_conservan_swbloqueado(self):
        self.client.force_authenticate(self.editor)
        rec = {
            'tipo': 'diaria', 'intervalo': 1,
            'fin': {'tipo': 'ocurrencias', 'n': 2},
        }
        r = self.client.post(EVENTOS, {**self.datos, 'SwBloqueado': True, 'recurrencia': rec},
                             format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data['recurrencia_creadas'], 2)
        self.assertEqual(Evento.objects.filter(SwBloqueado=True).count(), 3)

        original = self._crear(SwBloqueado=False)
        r = self.client.post(f'{EVENTOS}{original.id}/duplicar/',
                             {'fechas': ['2026-05-12']}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(Evento.objects.filter(fecha=date(2026, 5, 12), SwBloqueado=False).count(), 1)


class BloqueoMasivoTest(TestCase):

    URL = f'{EVENTOS}bloquear-masivo/'

    def setUp(self):
        self.client = APIClient()
        self.tipo = TipoEvento.objects.create(nombre='Culto')
        self.area = AreaTrabajo.objects.create(codigo_area='A01', nombre_area='Alabanza')
        self.cong = Congregacion.objects.create(codigo='C001', nombre='Central')
        self.cong2 = Congregacion.objects.create(codigo='C002', nombre='Norte')

        self.permisos = {c: perm(c) for c in ('agenda.acceder', 'agenda.editar', 'agenda.agregar')}
        self.rol_lector = Role.objects.create(NameRole='Lector')
        self.rol_lector.permissions.set([self.permisos['agenda.acceder'], self.permisos['agenda.agregar']])
        self.rol_editor = Role.objects.create(NameRole='Editor')
        self.rol_editor.permissions.set(self.permisos.values())
        self.rol_admin = Role.objects.create(NameRole='Administrador')
        self.rol_admin.permissions.set([self.permisos['agenda.acceder']])

        self.lector = User.objects.create_user(
            login='lector', email='lector@erp.local', password='Test2025*', role=self.rol_lector)
        self.editor = User.objects.create_user(
            login='editor', email='editor@erp.local', password='Test2025*', role=self.rol_editor)
        self.admin = User.objects.create_user(
            login='admin', email='admin@erp.local', password='Test2025*', role=self.rol_admin)

        self.ev1 = self._crear(descripcion='Culto')
        self.ev2 = self._crear(descripcion='Culto', congregacion=self.cong2)
        self.ev3 = self._crear(descripcion='Reunión de oración')

    def _crear(self, **extra):
        datos = dict(
            fecha=date(2026, 5, 10), hora='09:00',
            tipo_evento=self.tipo, area=self.area, congregacion=self.cong,
            descripcion='Culto')
        datos.update(extra)
        return Evento.objects.create(**datos)

    def test_solo_contar_y_bloquear_desbloquear_segun_filtros(self):
        self.client.force_authenticate(self.editor)

        r = self.client.post(self.URL, {'descripcion': 'Culto', 'solo_contar': True}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['total'], 2)
        self.assertFalse(Evento.objects.filter(SwBloqueado=True).exists())

        r = self.client.post(self.URL, {'tipo_evento': [str(self.tipo.id)], 'SwBloqueado': True},
                             format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['actualizados'], 3)
        self.assertEqual(Evento.objects.filter(SwBloqueado=True).count(), 3)

        r = self.client.post(self.URL, {'descripcion': 'oración', 'SwBloqueado': False},
                             format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['actualizados'], 1)
        self.ev3.refresh_from_db()
        self.assertFalse(self.ev3.SwBloqueado)
        self.assertEqual(Evento.objects.filter(SwBloqueado=True).count(), 2)

    def test_sin_filtros_devuelve_400(self):
        self.client.force_authenticate(self.editor)
        r = self.client.post(self.URL, {'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Evento.objects.filter(SwBloqueado=True).exists())

    def test_sin_permiso_devuelve_403(self):
        self.client.force_authenticate(self.lector)
        r = self.client.post(self.URL, {'descripcion': 'Culto', 'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 403)
        self.assertFalse(Evento.objects.filter(SwBloqueado=True).exists())

    def test_administrador_asumiendo_otro_rol_puede_bloquear_masivo(self):
        self.admin.rol_efectivo = self.rol_lector
        self.client.force_authenticate(self.admin)
        r = self.client.post(self.URL, {'area': ['A01'], 'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['actualizados'], 3)

    def test_respeta_alcance_por_congregacion(self):
        self.rol_editor.congregaciones.add(self.cong)
        self.client.force_authenticate(self.editor)

        r = self.client.post(self.URL, {'descripcion': 'Culto', 'solo_contar': True}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['total'], 1)

        r = self.client.post(self.URL, {'descripcion': 'Culto', 'SwBloqueado': True}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['actualizados'], 1)
        self.ev1.refresh_from_db()
        self.ev2.refresh_from_db()
        self.assertTrue(self.ev1.SwBloqueado)
        self.assertFalse(self.ev2.SwBloqueado)

    def test_requiere_valor_booleano(self):
        self.client.force_authenticate(self.editor)
        r = self.client.post(self.URL, {'descripcion': 'Culto'}, format='json')
        self.assertEqual(r.status_code, 400)
