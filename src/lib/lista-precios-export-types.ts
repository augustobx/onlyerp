import { getUnidadLabel, type TipoMedicionType } from "@/lib/utils";

export type OrdenListaPrecios = "MARCA_NOMBRE" | "CATEGORIA_NOMBRE" | "NOMBRE" | "CODIGO";

export type ModoActualizacion = "TODOS" | "DESTACAR_ACTUALIZADOS" | "SOLO_ACTUALIZADOS";

export type AgrupacionListaPrecios = "MARCA" | "CATEGORIA" | "NINGUNA";

export interface FiltrosExportacionListaPrecios {
  listaPrecioId: number;
  marcaIds?: number[];
  categoriaIds?: number[];
  proveedorId?: number | null;
  soloConStock?: boolean;
  modoActualizacion?: ModoActualizacion;
  diasActualizacion?: number;
  busqueda?: string;
  orden?: OrdenListaPrecios;
}

export interface OpcionesPresentacionListaPrecios {
  agruparPor: AgrupacionListaPrecios;
  mostrarCodigo: boolean;
  mostrarStock: boolean;
  mostrarUnidad: boolean;
  notaPie: string;
}

export interface ItemListaPreciosExportable {
  id: number;
  codigo_articulo: string;
  nombre_producto: string;
  marca: string;
  categoria: string;
  proveedor: string;
  tipo_medicion: TipoMedicionType;
  unidad_label: string;
  moneda: "ARS" | "USD";
  precio_final: number;
  stock_disponible: number;
  actualizado_reciente: boolean;
}

export interface DatosListaPreciosExportable {
  empresa: {
    nombre_fantasia: string;
    razon_social: string;
    cuit: string;
    direccion: string;
    telefono: string;
    redes_sociales: string;
    logo_url: string | null;
  };
  lista: {
    id: number;
    nombre: string;
  };
  fecha_emision_iso: string;
  resumen_filtros: string[];
  total_items: number;
  items: ItemListaPreciosExportable[];
}

export function formatPrecioExport(precio: number, moneda: "ARS" | "USD"): string {
  const num = new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(precio);
  return moneda === "USD" ? `US$ ${num}` : `$ ${num}`;
}

export function formatUnidadExport(tipo: TipoMedicionType): string {
  return getUnidadLabel(tipo);
}
