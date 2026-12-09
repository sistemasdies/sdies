from django.db import migrations
from django.db.models import Q

MODULE = 'idiomas'
LABEL = 'Idiomas'
ACTIONS = ['acceder', 'listar', 'agregar', 'editar', 'borrar']


def crear_permisos(apps, schema_editor):
    Permission = apps.get_model('users', 'Permission')
    Role = apps.get_model('users', 'Role')

    nuevos = []
    for act in ACTIONS:
        perm, _ = Permission.objects.get_or_create(
            code=f'{MODULE}.{act}',
            defaults={'name': f'{LABEL} — {act}', 'module': MODULE},
        )
        nuevos.append(perm)

    # Quien administra el plan de cuentas también administra sus idiomas.
    roles = Role.objects.filter(
        Q(permissions__code='plan_cuentas.editar') | Q(NameRole='Administrador')
    ).distinct()
    for role in roles:
        role.permissions.add(*nuevos)


def eliminar_permisos(apps, schema_editor):
    Permission = apps.get_model('users', 'Permission')
    Permission.objects.filter(module=MODULE).delete()


class Migration(migrations.Migration):

    dependencies = [
        ('users', '0031_permisos_generar_presupuesto'),
    ]

    operations = [
        migrations.RunPython(crear_permisos, eliminar_permisos),
    ]
