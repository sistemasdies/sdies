from django.db import migrations, models
import django.db.models.deletion


def migrar_visitados(apps, schema_editor):
    """Convierte visitado (Membresia) -> Tercero de esa membresía."""
    Visitacion = apps.get_model('actividades', 'Visitacion')
    Membresia = apps.get_model('membresia', 'Membresia')
    Tercero = apps.get_model('accounting', 'Tercero')

    for v in Visitacion.objects.all().iterator():
        if not v.visitado_id:
            continue
        membresia = Membresia.objects.filter(pk=v.visitado_id).first()
        if not membresia:
            continue
        # Membresia.tercero apunta por cédula; visitado_tercero por PK (UUID).
        tercero = Tercero.objects.filter(cedula=membresia.tercero_id).first()
        if not tercero:
            continue
        v.visitado_tercero_id = tercero.pk
        v.save(update_fields=['visitado_tercero'])


def revertir_visitados(apps, schema_editor):
    """Best-effort: Tercero -> Membresia si la persona tiene una."""
    Visitacion = apps.get_model('actividades', 'Visitacion')
    Membresia = apps.get_model('membresia', 'Membresia')
    Tercero = apps.get_model('accounting', 'Tercero')

    for v in Visitacion.objects.all().iterator():
        if not v.visitado_tercero_id:
            continue
        tercero = Tercero.objects.filter(pk=v.visitado_tercero_id).first()
        if not tercero:
            continue
        membresia = Membresia.objects.filter(tercero_id=tercero.cedula).first()
        if not membresia:
            continue
        v.visitado_id = membresia.pk
        v.save(update_fields=['visitado'])


class Migration(migrations.Migration):

    dependencies = [
        ('actividades', '0005_alter_asistencia_tema_predicacion'),
        ('accounting', '0014_tercero_latitud_tercero_longitud'),
    ]

    operations = [
        # 1. Campo temporal hacia el tercero.
        migrations.AddField(
            model_name='visitacion',
            name='visitado_tercero',
            field=models.ForeignKey(
                null=True, on_delete=django.db.models.deletion.PROTECT,
                related_name='visitas_recibidas', to='accounting.tercero'),
        ),
        # 2. Copiar datos de la membresía al tercero.
        migrations.RunPython(migrar_visitados, revertir_visitados),
        # 3. Permitir nulos en la FK antigua para poder retirarla.
        migrations.AlterField(
            model_name='visitacion',
            name='visitado',
            field=models.ForeignKey(
                null=True, on_delete=django.db.models.deletion.PROTECT,
                related_name='visitas_recibidas', to='membresia.membresia'),
        ),
        # 4. Eliminar la FK antigua.
        migrations.RemoveField(
            model_name='visitacion',
            name='visitado',
        ),
        # 5. La columna temporal pasa a ser `visitado`.
        migrations.RenameField(
            model_name='visitacion',
            old_name='visitado_tercero',
            new_name='visitado',
        ),
        # 6. Obligatorio.
        migrations.AlterField(
            model_name='visitacion',
            name='visitado',
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.PROTECT,
                related_name='visitas_recibidas', to='accounting.tercero'),
        ),
    ]
