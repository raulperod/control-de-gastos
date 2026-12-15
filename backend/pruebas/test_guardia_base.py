"""La guardia que impide migrar o vaciar la base de otro proyecto de Supabase."""

from pruebas.conftest import es_contenedor_de_este_proyecto, leer_id_del_proyecto

PROYECTO = "CONTROL_GASTOS-nube"


def test_rechaza_el_contenedor_de_otro_proyecto():
    assert not es_contenedor_de_este_proyecto("supabase_db_tessera", PROYECTO)


def test_acepta_el_contenedor_de_este_proyecto():
    assert es_contenedor_de_este_proyecto(f"supabase_db_{PROYECTO}", PROYECTO)
    assert es_contenedor_de_este_proyecto(f"supabase_db_{PROYECTO}\n", PROYECTO)


def test_rechaza_cadena_vacia():
    assert not es_contenedor_de_este_proyecto("", PROYECTO)


def test_rechaza_otro_servicio_del_mismo_proyecto():
    assert not es_contenedor_de_este_proyecto(f"supabase_kong_{PROYECTO}", PROYECTO)


def test_el_id_se_lee_de_la_configuracion_de_supabase():
    assert leer_id_del_proyecto() == PROYECTO
