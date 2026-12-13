"""Tests de Asistencia: predicador, selector sin alcance y fotos en Cloudinary."""
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounting.models import Tercero
from apps.actividades.models import Asistencia
from apps.congregacion.models import Congregacion
from apps.membresia.models import Membresia
from apps.users.models import Role, User

URL = '/api/actividades/asistencias/'
PREDICADORES = f'{URL}predicadores/'


def _crear_usuario(login, congregaciones):
    role = Role.objects.create(NameRole=f'Rol-{login}')
    role.congregaciones.set(congregaciones)
    user = User.objects.create_user(
        login=login, email=f'{login}@erp.local', password='Test2025*')
    user.role = role
    user.save()
    return user


class AsistenciaBase(TestCase):

    def setUp(self):
        self.client = APIClient()
        self.admin = User.objects.create_superuser(
            login='rootasis', email='rootasis@erp.local', password='Test2025*')
        self.client.force_authenticate(self.admin)

        self.cong_a = Congregacion.objects.create(codigo='A001', nombre='Central')
        self.cong_b = Congregacion.objects.create(codigo='B001', nombre='Betel')
        self.predicador = self._membresia('3001', self.cong_b, 'Luis', 'Perez')

    def _membresia(self, cedula, congregacion, nombre1='Miembro', apellido1='Test'):
        tercero = Tercero.objects.create(
            cedula=cedula, tipo_persona='N', nombre1=nombre1, apellido1=apellido1)
        return Membresia.objects.create(
            tercero=tercero, estado_id='1', congregacion=congregacion)

    def _payload(self, **kwargs):
        data = {
            'fecha': '2026-01-10',
            'congregacion': self.cong_a.codigo,
            'creyentes': 20,
            'simpatizantes': 5,
            'visitas': 2,
            'ninos': 4,
            'online': 3,
            'tema_predicacion': 'La fe',
            'comentarios': 'Culto dominical',
        }
        data.update(kwargs)
        return data


class PredicadorAsistenciaTest(AsistenciaBase):

    def test_crea_sin_predicador(self):
        r = self.client.post(URL, self._payload(), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertIsNone(r.data['predicador'])
        self.assertEqual(r.data['predicador_cedula'], '')
        self.assertEqual(r.data['predicador_nombre'], '')

    def test_crea_con_predicador_de_otra_congregacion(self):
        r = self.client.post(
            URL, self._payload(predicador=str(self.predicador.id)), format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(str(r.data['predicador']), str(self.predicador.id))
        self.assertEqual(r.data['predicador_cedula'], '3001')
        self.assertEqual(r.data['predicador_nombre'], 'Luis Perez')

    def test_actualizacion_completa_permite_quitar_predicador(self):
        asistencia = Asistencia.objects.create(
            fecha='2026-01-10', congregacion=self.cong_a, predicador=self.predicador)
        r = self.client.put(
            f'{URL}{asistencia.id}/', self._payload(predicador=None), format='json')
        self.assertEqual(r.status_code, 200, r.data)
        asistencia.refresh_from_db()
        self.assertIsNone(asistencia.predicador)


class PredicadoresSinAlcanceTest(AsistenciaBase):

    def test_devuelve_membresias_de_cualquier_congregacion(self):
        self._membresia('3100', self.cong_a, 'Local', 'Central')
        restringido = _crear_usuario('pred_a', [self.cong_a])
        self.client.force_authenticate(restringido)

        r = self.client.get(PREDICADORES)
        self.assertEqual(r.status_code, 200)
        cedulas = {m['tercero']['cedula'] for m in r.data['results']}
        self.assertIn('3001', cedulas)
        self.assertIn('3100', cedulas)

    def test_filtra_por_busqueda(self):
        self._membresia('3200', self.cong_a, 'Buscable', 'Unico')
        r = self.client.get(PREDICADORES, {'search': 'Buscable'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data['count'], 1)
        self.assertEqual(r.data['results'][0]['tercero']['cedula'], '3200')


SUBIR = 'apps.actividades.views.cloudinary_service.subir_foto'
ELIMINAR = 'apps.actividades.views.cloudinary_service.eliminar_foto'


class FotosAsistenciaTest(AsistenciaBase):
    """Las dos fotos opcionales se guardan por congregación en Cloudinary."""

    def setUp(self):
        super().setUp()
        self.asistencia = Asistencia.objects.create(
            fecha='2026-01-11', congregacion=self.cong_a)
        self.url_grupo = f'{URL}{self.asistencia.id}/foto/grupo/'
        self.url_predicador = f'{URL}{self.asistencia.id}/foto/predicador/'

    def _archivo(self, nombre='foto.jpg', tipo='image/jpeg', contenido=b'imagen'):
        return SimpleUploadedFile(nombre, contenido, content_type=tipo)

    def _subida(self, public_id):
        return {
            'secure_url': f'https://res.cloudinary.com/demo/{public_id}.jpg',
            'public_id': public_id,
        }

    def _public_id(self, tipo, codigo='A001'):
        return f'sdies/asistencias/{codigo}/{tipo}_{self.asistencia.id}'

    def test_subir_foto_grupo_usa_carpeta_de_la_congregacion(self):
        with patch(SUBIR, return_value=self._subida(self._public_id('grupo'))) as subir:
            r = self.client.post(self.url_grupo, {'imagen': self._archivo()}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        kwargs = subir.call_args.kwargs
        self.assertEqual(kwargs['folder'], 'sdies/asistencias/A001')
        self.assertEqual(kwargs['public_id'], f'grupo_{self.asistencia.id}')
        self.assertFalse(kwargs['transformar'])
        self.asistencia.refresh_from_db()
        self.assertEqual(self.asistencia.foto_grupo_public_id, self._public_id('grupo'))
        self.assertEqual(r.data['foto_grupo'], self.asistencia.foto_grupo)
        self.assertEqual(self.asistencia.foto_predicador, '')

    def test_subir_foto_predicador_es_independiente_de_la_de_grupo(self):
        with patch(SUBIR, return_value=self._subida(self._public_id('predicador'))) as subir:
            r = self.client.post(
                self.url_predicador, {'imagen': self._archivo()}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(
            subir.call_args.kwargs['public_id'], f'predicador_{self.asistencia.id}')
        self.asistencia.refresh_from_db()
        self.assertEqual(self.asistencia.foto_predicador_public_id, self._public_id('predicador'))
        self.assertEqual(self.asistencia.foto_grupo, '')

    def test_reemplazar_en_otra_carpeta_borra_el_public_id_anterior(self):
        self.asistencia.foto_grupo = 'https://res.cloudinary.com/demo/anterior.jpg'
        self.asistencia.foto_grupo_public_id = self._public_id('grupo', codigo='A000')
        self.asistencia.save()
        with patch(SUBIR, return_value=self._subida(self._public_id('grupo'))), \
                patch(ELIMINAR) as eliminar:
            r = self.client.post(self.url_grupo, {'imagen': self._archivo()}, format='multipart')
        self.assertEqual(r.status_code, 200, r.data)
        eliminar.assert_called_once_with(self._public_id('grupo', codigo='A000'))

    def test_eliminar_foto_limpia_url_y_public_id(self):
        self.asistencia.foto_grupo = 'https://res.cloudinary.com/demo/grupo.jpg'
        self.asistencia.foto_grupo_public_id = self._public_id('grupo')
        self.asistencia.save()
        with patch(ELIMINAR) as eliminar:
            r = self.client.delete(self.url_grupo)
        self.assertEqual(r.status_code, 204, r.data)
        eliminar.assert_called_once_with(self._public_id('grupo'))
        self.asistencia.refresh_from_db()
        self.assertEqual(self.asistencia.foto_grupo, '')
        self.assertEqual(self.asistencia.foto_grupo_public_id, '')

    def test_eliminar_asistencia_borra_sus_dos_fotos(self):
        self.asistencia.foto_grupo_public_id = self._public_id('grupo')
        self.asistencia.foto_predicador_public_id = self._public_id('predicador')
        self.asistencia.save()
        with patch(ELIMINAR) as eliminar:
            r = self.client.delete(f'{URL}{self.asistencia.id}/')
        self.assertEqual(r.status_code, 204, r.data)
        self.assertEqual(
            {c.args[0] for c in eliminar.call_args_list},
            {self._public_id('grupo'), self._public_id('predicador')})

    def test_rechaza_formato_no_permitido(self):
        with patch(SUBIR) as subir:
            r = self.client.post(
                self.url_grupo,
                {'imagen': self._archivo('nota.txt', 'text/plain')},
                format='multipart')
        self.assertEqual(r.status_code, 400)
        subir.assert_not_called()

    def test_rechaza_imagen_mayor_a_5_mb(self):
        grande = self._archivo(contenido=b'x' * (5 * 1024 * 1024 + 1))
        with patch(SUBIR) as subir:
            r = self.client.post(self.url_grupo, {'imagen': grande}, format='multipart')
        self.assertEqual(r.status_code, 400)
        subir.assert_not_called()

    def test_exige_el_campo_imagen(self):
        r = self.client.post(self.url_grupo, {}, format='multipart')
        self.assertEqual(r.status_code, 400)

    def test_no_permite_fotos_de_otra_congregacion(self):
        restringido = _crear_usuario('foto_b', [self.cong_b])
        self.client.force_authenticate(restringido)
        r = self.client.post(self.url_grupo, {'imagen': self._archivo()}, format='multipart')
        self.assertEqual(r.status_code, 404)

    def test_actualizar_asistencia_conserva_las_fotos(self):
        self.asistencia.foto_grupo = 'https://res.cloudinary.com/demo/grupo.jpg'
        self.asistencia.foto_grupo_public_id = self._public_id('grupo')
        self.asistencia.save()
        r = self.client.put(
            f'{URL}{self.asistencia.id}/',
            self._payload(fecha='2026-01-11', foto_grupo='https://evil.example/x.jpg'),
            format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.asistencia.refresh_from_db()
        self.assertEqual(self.asistencia.foto_grupo, 'https://res.cloudinary.com/demo/grupo.jpg')
