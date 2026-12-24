"""Tests de edición de datos propios (PATCH /api/users/me/)."""
import datetime

from django.test import TestCase
from rest_framework.test import APIClient

from apps.users.models import Role, User

URL = '/api/users/me/'


class PerfilPropioTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(login='jperez', email='jperez@erp.local',
                                             password='Test2025*')
        self.client.force_authenticate(self.user)

    def test_patch_actualiza_datos_permitidos(self):
        r = self.client.patch(URL, {
            'NameUser': 'Juan Perez', 'caja_user': 'CAJA1',
            'centro_costo_user': 'CC005', 'frase_verificacion': 'Mi frase',
        })
        self.assertEqual(r.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.NameUser, 'Juan Perez')
        self.assertEqual(self.user.caja_user, 'CAJA1')
        self.assertEqual(self.user.centro_costo_user, 'CC005')

    def test_patch_no_permite_cambiar_rol_ni_login(self):
        otro = User.objects.create_user(login='ana', email='ana@erp.local',
                                        password='Test2025*')
        r = self.client.patch(URL, {'login': 'hacker', 'role': otro.role_id,
                                    'is_staff': True}, format='json')
        self.assertEqual(r.status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.user.login, 'jperez')
        self.assertFalse(self.user.is_staff)

    def test_patch_email_duplicado_devuelve_error(self):
        User.objects.create_user(login='ana', email='ana@erp.local', password='Test2025*')
        r = self.client.patch(URL, {'email': 'ana@erp.local'})
        self.assertEqual(r.status_code, 400)
        self.assertIn('email', r.data)

    def test_get_me_devuelve_el_usuario_autenticado(self):
        r = self.client.get(URL)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['login'], 'jperez')


class PerfilFechaCierreTest(TestCase):
    """Cada usuario solo puede adelantar su propia fecha de cierre."""

    def setUp(self):
        self.client = APIClient()
        self.rol_sin_editar = Role.objects.create(NameRole='Lectura')
        self.user = User.objects.create_user(
            login='jperez', email='jperez@erp.local', password='Test2025*',
            role=self.rol_sin_editar, fecha_cierre=datetime.date(2026, 1, 31))
        self.otro = User.objects.create_user(
            login='ana', email='ana@erp.local', password='Test2025*',
            fecha_cierre=datetime.date(2026, 3, 31))
        self.client.force_authenticate(self.user)

    def test_adelanta_propia_fecha_sin_permisos_de_usuarios(self):
        r = self.client.patch(URL, {'fecha_cierre': '2026-02-28'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.user.refresh_from_db()
        self.assertEqual(self.user.fecha_cierre, datetime.date(2026, 2, 28))
        self.otro.refresh_from_db()
        self.assertEqual(self.otro.fecha_cierre, datetime.date(2026, 3, 31))

    def test_rechaza_fecha_igual_o_anterior(self):
        for fecha in ('2026-01-31', '2026-01-30'):
            r = self.client.patch(URL, {'fecha_cierre': fecha}, format='json')
            self.assertEqual(r.status_code, 400)
            self.assertIn('fecha_cierre', r.data['detail'])
            self.user.refresh_from_db()
            self.assertEqual(self.user.fecha_cierre, datetime.date(2026, 1, 31))

    def test_rechaza_quitar_la_fecha(self):
        r = self.client.patch(URL, {'fecha_cierre': None}, format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('fecha_cierre', r.data['detail'])
        self.user.refresh_from_db()
        self.assertEqual(self.user.fecha_cierre, datetime.date(2026, 1, 31))

    def test_permite_primera_fecha_si_no_tenia(self):
        self.user.fecha_cierre = None
        self.user.save(update_fields=['fecha_cierre'])
        r = self.client.patch(URL, {'fecha_cierre': '2026-01-01'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.user.refresh_from_db()
        self.assertEqual(self.user.fecha_cierre, datetime.date(2026, 1, 1))

    def test_puede_guardar_otros_datos_sin_enviar_fecha_cierre(self):
        r = self.client.patch(URL, {'NameUser': 'Juan Perez'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.user.refresh_from_db()
        self.assertEqual(self.user.NameUser, 'Juan Perez')
        self.assertEqual(self.user.fecha_cierre, datetime.date(2026, 1, 31))