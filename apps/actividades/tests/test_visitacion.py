"""Tests de Visitación: visitado como Tercero natural y permisos por congregación."""
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Tercero
from apps.actividades.models import Visitacion
from apps.congregacion.models import Congregacion
from apps.membresia.models import Membresia
from apps.users.models import Role, User

URL = '/api/actividades/visitaciones/'
RESPONSABLES = f'{URL}responsables/'


def _crear_usuario(login, congregaciones=None):
    role = Role.objects.create(NameRole=f'Rol-{login}')
    if congregaciones is not None:
        role.congregaciones.set(congregaciones)
    user = User.objects.create_user(
        login=login, email=f'{login}@erp.local', password='Test2025*')
    user.role = role
    user.save()
    return user


class VisitacionBase(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='rootvis', email='rootvis@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cong_a = Congregacion.objects.create(codigo='A001', nombre='Central')
        self.cong_b = Congregacion.objects.create(codigo='B001', nombre='Betel')

        self.visitado = Tercero.objects.create(
            cedula='2001', tipo_persona='N', nombre1='Ana', apellido1='Lopez')
        self.responsable_tercero = Tercero.objects.create(
            cedula='3001', tipo_persona='N', nombre1='Luis', apellido1='Perez')
        self.responsable = Membresia.objects.create(
            tercero=self.responsable_tercero, estado_id='1', congregacion=self.cong_a)

    def _payload(self, **kwargs):
        data = {
            'fecha': '2026-01-10',
            'congregacion': self.cong_a.codigo,
            'modo': '1',
            'visitado': str(self.visitado.id),
            'responsable': str(self.responsable.id),
            'objeto_visita': 'Visita de cortesía',
        }
        data.update(kwargs)
        return data

    def _membresia(self, cedula, congregacion, **kwargs):
        tercero = Tercero.objects.create(
            cedula=cedula, tipo_persona='N', nombre1=kwargs.get('nombre1', 'Miembro'),
            apellido1=kwargs.get('apellido1', 'Test'))
        return Membresia.objects.create(
            tercero=tercero, estado_id='1', congregacion=congregacion)


class CrearVisitacionTest(VisitacionBase):

    def test_crea_con_persona_natural_sin_membresia(self):
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(str(r.data['visitado']), str(self.visitado.id))
        self.assertEqual(r.data['visitado_cedula'], '2001')
        self.assertEqual(r.data['visitado_nombre'], 'Ana Lopez')
        self.assertTrue(Visitacion.objects.filter(
            visitado_id=self.visitado.id).exists())

    def test_crea_con_persona_natural_inactiva(self):
        self.visitado.is_active = False
        self.visitado.save(update_fields=['is_active'])
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)

    def test_rechaza_persona_juridica(self):
        juridico = Tercero.objects.create(
            cedula='4001', tipo_persona='J', razon_social='Empresa SAS')
        r = self.client.post(URL, self._payload(visitado=str(juridico.id)), format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('visitado', str(r.data))

    def test_visitado_con_membresia_en_otra_congregacion_permitido(self):
        # La persona tiene membresía en B, pero la visitación es de A.
        self._membresia('2100', self.cong_b, nombre1='Otra', apellido1='Congregacion')
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)

    def test_responsable_de_otra_congregacion_permitido(self):
        responsable_b = self._membresia('3100', self.cong_b)
        r = self.client.post(
            URL, self._payload(responsable=str(responsable_b.id)), format='json')
        self.assertEqual(r.status_code, 201, r.data)


class AlcanceCongregacionTest(VisitacionBase):

    def setUp(self):
        super().setUp()
        self.restringido = _crear_usuario('rest', [self.cong_a])
        self.otro = _crear_usuario('otroc', [self.cong_b])

    def test_crea_visita_de_su_congregacion(self):
        self.client.force_authenticate(self.restringido)
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)

    def test_no_crea_visita_de_otra_congregacion(self):
        self.client.force_authenticate(self.restringido)
        r = self.client.post(
            URL, self._payload(congregacion=self.cong_b.codigo), format='json')
        self.assertEqual(r.status_code, 400)
        self.assertIn('congregacion', str(r.data))

    def test_solo_ve_visitas_de_su_congregacion(self):
        Visitacion.objects.create(
            item=1, congregacion=self.cong_a, fecha='2026-01-01', modo='1',
            visitado=self.visitado, objeto_visita='A', responsable=self.responsable)
        Visitacion.objects.create(
            item=1, congregacion=self.cong_b, fecha='2026-01-02', modo='1',
            visitado=self.visitado, objeto_visita='B', responsable=self.responsable)

        self.client.force_authenticate(self.restringido)
        r = self.client.get(URL)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 1)
        self.assertEqual(r.data['results'][0]['congregacion'], 'A001')


class ResponsablesSinAlcanceTest(VisitacionBase):

    def test_devuelve_membresias_de_cualquier_congregacion(self):
        self._membresia('3200', self.cong_b, nombre1='Remoto', apellido1='Betel')
        restringido = _crear_usuario('resp_a', [self.cong_a])
        self.client.force_authenticate(restringido)

        r = self.client.get(RESPONSABLES)
        self.assertEqual(r.status_code, 200)
        cedulas = {m['tercero']['cedula'] for m in r.data['results']}
        self.assertIn('3200', cedulas)
        self.assertIn('3001', cedulas)

    def test_filtra_por_busqueda(self):
        self._membresia('3300', self.cong_b, nombre1='Buscable', apellido1='Unico')
        r = self.client.get(RESPONSABLES, {'search': 'Buscable'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 1)
        self.assertEqual(r.data['results'][0]['tercero']['cedula'], '3300')


class ActualizarVisitacionTest(VisitacionBase):

    def _crear(self):
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        return Visitacion.objects.get(pk=r.data['id'])

    def test_patch_parcial_no_exige_campos_obligatorios(self):
        visita = self._crear()
        r = self.client.patch(
            f'{URL}{visita.id}/', {'objeto_visita': 'Actualizado'}, format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['objeto_visita'], 'Actualizado')
        self.assertEqual(str(r.data['visitado']), str(self.visitado.id))

    def test_put_completo(self):
        visita = self._crear()
        r = self.client.put(
            f'{URL}{visita.id}/', self._payload(objeto_visita='Otro objeto'),
            format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['objeto_visita'], 'Otro objeto')
