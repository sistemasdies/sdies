"""Tests del multi-idioma de cuentas (Idiomas y CuentasEnIdiomas)."""
from rest_framework.test import APIClient
from django.test import TestCase

from apps.accounting.models import Cuenta, CuentaEnIdioma, Idioma
from apps.accounting.services.idiomas_service import (
    activar_idioma,
    asegurar_idioma_base,
)
from apps.users.models import Permission, Role, User

IDIOMAS = '/api/idiomas/'
CUENTAS = '/api/accounts/'


def _crear_rol(login, permisos):
    role = Role.objects.create(NameRole=f'Rol-{login}')
    for code in permisos:
        perm, _ = Permission.objects.get_or_create(
            code=code,
            defaults={'name': code, 'module': code.split('.')[0]},
        )
        role.permissions.add(perm)
    user = User.objects.create_user(login=login, email=f'{login}@erp.local',
                                    password='Test2025*')
    user.role = role
    user.save()
    return user


class IdiomasBase(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='rootid', email='rootid@erp.local',
            password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cuenta1 = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general',
            es_detalle=True, is_active=True)
        self.cuenta2 = Cuenta.objects.create(
            codigo='110510', descripcion='Cajas menores',
            es_detalle=True, is_active=True)

        self.es, _ = Idioma.objects.get_or_create(
            CodIdioma='ES', defaults={'Idioma': 'Español', 'activo': True})
        if not Idioma.objects.filter(activo=True).exists():
            Idioma.objects.filter(pk='ES').update(activo=True)
        asegurar_idioma_base()


class CrearIdiomaTest(IdiomasBase):

    def test_crear_idioma_copia_descripciones_del_espanol(self):
        r = self.client.post(IDIOMAS, {'CodIdioma': 'en', 'Idioma': 'English'},
                             format='json')
        self.assertEqual(r.status_code, 201)
        self.assertEqual(r.data['CodIdioma'], 'EN')
        self.assertFalse(r.data['activo'])

        traducciones = {
            t.cuenta_id: t.descripcion
            for t in CuentaEnIdioma.objects.filter(idioma_id='EN')
        }
        self.assertEqual(traducciones['110505'], 'Caja general')
        self.assertEqual(traducciones['110510'], 'Cajas menores')

    def test_no_permite_codigo_duplicado(self):
        self.client.post(IDIOMAS, {'CodIdioma': 'EN', 'Idioma': 'English'},
                         format='json')
        r = self.client.post(IDIOMAS, {'CodIdioma': 'EN', 'Idioma': 'Inglés'},
                             format='json')
        self.assertEqual(r.status_code, 400)

    def test_codigo_de_solo_tres_caracteres(self):
        r = self.client.post(IDIOMAS, {'CodIdioma': 'ABCD', 'Idioma': 'Largo'},
                             format='json')
        self.assertEqual(r.status_code, 400)


class ActivarIdiomaTest(IdiomasBase):

    def _crear_idioma(self, codigo, nombre):
        return Idioma.objects.create(CodIdioma=codigo, Idioma=nombre)

    def test_activar_reemplaza_todas_las_descripciones(self):
        en = self._crear_idioma('EN', 'English')
        CuentaEnIdioma.objects.update_or_create(
            idioma=en, cuenta=self.cuenta1,
            defaults={'descripcion': 'Cash general'})

        r = self.client.post(f'{IDIOMAS}EN/activar/', format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data['activo'])

        self.cuenta1.refresh_from_db()
        self.cuenta2.refresh_from_db()
        self.assertEqual(self.cuenta1.descripcion, 'Cash general')
        self.assertEqual(self.cuenta2.descripcion, 'Cajas menores')

        self.assertTrue(Idioma.objects.get(pk='EN').activo)
        self.assertFalse(Idioma.objects.get(pk='ES').activo)
        self.assertEqual(Idioma.objects.filter(activo=True).count(), 1)

    def test_activar_usa_espanol_cuando_falta_la_traduccion(self):
        en = self._crear_idioma('EN', 'English')
        CuentaEnIdioma.objects.update_or_create(
            idioma=en, cuenta=self.cuenta1,
            defaults={'descripcion': 'Cash general'})

        activar_idioma('EN')

        self.cuenta2.refresh_from_db()
        self.assertEqual(self.cuenta2.descripcion, 'Cajas menores')
        # La traducción faltante se rellenó explícitamente con el valor base.
        self.assertTrue(CuentaEnIdioma.objects.filter(
            idioma=en, cuenta=self.cuenta2, descripcion='Cajas menores').exists())

    def test_activar_idioma_ya_activo_no_cambia_nada(self):
        self.cuenta1.descripcion = 'Texto editado en español'
        self.cuenta1.save()
        r = self.client.post(f'{IDIOMAS}ES/activar/', format='json')
        self.assertEqual(r.status_code, 200)
        self.cuenta1.refresh_from_db()
        self.assertEqual(self.cuenta1.descripcion, 'Texto editado en español')

    def test_no_se_puede_eliminar_idioma_base_ni_activo(self):
        r = self.client.delete(f'{IDIOMAS}ES/', format='json')
        self.assertEqual(r.status_code, 400)

        self._crear_idioma('EN', 'English')
        activar_idioma('EN')
        r = self.client.delete(f'{IDIOMAS}EN/', format='json')
        self.assertEqual(r.status_code, 400)


class SincronizacionCuentasTest(IdiomasBase):

    def test_crear_cuenta_sincroniza_traduccion_activa(self):
        r = self.client.post(CUENTAS, {
            'codigo': '110515', 'descripcion': 'Nueva cuenta',
        }, format='json')
        self.assertEqual(r.status_code, 201)
        self.assertTrue(CuentaEnIdioma.objects.filter(
            idioma_id='ES', cuenta_id='110515',
            descripcion='Nueva cuenta').exists())

    def test_editar_descripcion_actualiza_traduccion_activa(self):
        r = self.client.put(f'{CUENTAS}{self.cuenta1.id}/', {
            'codigo': '110505', 'descripcion': 'Caja principal',
        }, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(CuentaEnIdioma.objects.filter(
            idioma_id='ES', cuenta_id='110505',
            descripcion='Caja principal').exists())

    def test_no_permite_cambiar_el_codigo_de_la_cuenta(self):
        r = self.client.patch(f'{CUENTAS}{self.cuenta1.id}/', {
            'codigo': '110599',
        }, format='json')
        self.assertEqual(r.status_code, 400)

    def test_borrar_cuenta_elimina_sus_traducciones(self):
        self.assertTrue(CuentaEnIdioma.objects.filter(cuenta_id='110505').exists())
        r = self.client.delete(f'{CUENTAS}{self.cuenta1.id}/')
        self.assertEqual(r.status_code, 204)
        self.assertFalse(CuentaEnIdioma.objects.filter(cuenta_id='110505').exists())


class PermisosIdiomasTest(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.cuenta = Cuenta.objects.create(
            codigo='110505', descripcion='Caja general', es_detalle=True)
        Idioma.objects.get_or_create(
            CodIdioma='ES', defaults={'Idioma': 'Español', 'activo': True})
        asegurar_idioma_base()

    def test_sin_permiso_no_puede_listar(self):
        user = _crear_rol('sinidiomas', ['plan_cuentas.editar'])
        self.client.force_authenticate(user)
        r = self.client.get(IDIOMAS)
        self.assertEqual(r.status_code, 403)

    def test_acceder_permite_listar_pero_no_crear(self):
        user = _crear_rol('soloacc', ['idiomas.acceder'])
        self.client.force_authenticate(user)
        self.assertEqual(self.client.get(IDIOMAS).status_code, 200)
        r = self.client.post(IDIOMAS, {'CodIdioma': 'EN', 'Idioma': 'English'},
                             format='json')
        self.assertEqual(r.status_code, 403)

    def test_editar_permite_activar(self):
        user = _crear_rol(
            'editidio', ['idiomas.acceder', 'idiomas.editar'])
        self.client.force_authenticate(user)
        Idioma.objects.create(CodIdioma='EN', Idioma='English')
        r = self.client.post(f'{IDIOMAS}EN/activar/', format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(Idioma.objects.get(pk='EN').activo)
