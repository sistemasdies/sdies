from django.db import migrations

MODULOS = [
    ('controles', 'Controles', ['acceder', 'editar']),
]


def crear_permisos(apps, schema_editor):
    Permission = apps.get_model('users', 'Permission')
    Role = apps.get_model('users', 'Role')

    nuevos = []
    for module, label, actions in MODULOS:
        for act in actions:
            perm, _ = Permission.objects.get_or_create(
                code=f'{module}.{act}',
                defaults={'name': f'{label} — {act}', 'module': module},
            )
            nuevos.append(perm)

    admin = Role.objects.filter(NameRole='Administrador').first()
    if admin:
        admin.permissions.add(*nuevos)


def eliminar_permisos(apps, schema_editor):
    Permission = apps.get_model('users', 'Permission')
    for module, _, _ in MODULOS:
        Permission.objects.filter(module=module).delete()


class Migration(migrations.Migration):
    dependencies = [
        ('users', '0033_permisos_agenda'),
    ]

    operations = [
        migrations.RunPython(crear_permisos, eliminar_permisos),
    ]
