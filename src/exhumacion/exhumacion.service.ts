import {
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository, InjectDataSource } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Nicho } from 'src/nicho/entities/nicho.entity';
import { Inhumacion } from 'src/inhumaciones/entities/inhumacion.entity';
import { HuecosNicho } from 'src/huecos-nichos/entities/huecos-nicho.entity';
import { CreateExhumacionDto } from './dto/create-exhumacion.dto';
import { UpdateExhumacionDto } from './dto/update-exhumacion.dto';
import { Exhumacion, EstadoExhumacion } from './entities/exhumacion.entity';

@Injectable()
export class ExhumacionService {
  constructor(
    @InjectRepository(Exhumacion)
    private readonly exhumacionRepository: Repository<Exhumacion>,
    @InjectRepository(Nicho)
    private readonly nichoRepository: Repository<Nicho>,
    @InjectRepository(Inhumacion)
    private readonly inhumacionRepository: Repository<Inhumacion>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // Crear nueva exhumación (con archivos opcionales)
  async create(
    createDto: CreateExhumacionDto,
    archivos?: Express.Multer.File[],
  ) {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const nichoOriginal = await queryRunner.manager.findOne(Nicho, {
        where: { id_nicho: createDto.nicho_original_id },
      });
      if (!nichoOriginal)
        throw new NotFoundException('Nicho original no encontrado');

      const inhumacion = await queryRunner.manager.findOne(Inhumacion, {
        where: { id_inhumacion: createDto.inhumacion_id },
        relations: ['id_requisitos_inhumacion', 'id_requisitos_inhumacion.id_hueco_nicho'],
      });
      if (!inhumacion)
        throw new NotFoundException('Inhumación no encontrada');

      const exhumacionExistente = await queryRunner.manager.findOne(Exhumacion, {
        where: { inhumacion_id: createDto.inhumacion_id },
      });

      if (exhumacionExistente) {
        throw new BadRequestException(
          `Ya existe una exhumación registrada para esta inhumación (${exhumacionExistente.codigo}). 
          No se puede registrar una nueva exhumación.`,
        );
      }

      const codigo = this.generarCodigoExhumacion();

      const exhumacion = queryRunner.manager.create(Exhumacion, {
        ...createDto,
        archivos: archivos?.[0]?.buffer || null,
        estado_pago: EstadoExhumacion.PENDIENTE,
        codigo,
        nichoOriginal,
        inhumacion,
      });

      const nuevaExhumacion = await queryRunner.manager.save(exhumacion);

      // Liberar el hueco asociado a esta inhumación
      const requisitos = inhumacion.id_requisitos_inhumacion;
      if (requisitos?.id_hueco_nicho) {
        const hueco = requisitos.id_hueco_nicho;
        hueco.estado = 'Disponible';
        hueco.id_fallecido = null as any;
        await queryRunner.manager.save(hueco);
      }

      // Dejar observación en el nicho (sin cambiar estadoVenta)
      const observacionBase = nichoOriginal.observaciones
        ? `${nichoOriginal.observaciones} | `
        : '';
      nichoOriginal.observaciones = `${observacionBase}Liberado por exhumación (${new Date().toLocaleDateString()})`;
      await queryRunner.manager.save(nichoOriginal);

      await queryRunner.commitTransaction();

      return {
        mensaje: 'Exhumación registrada y hueco liberado correctamente',
        exhumacion: nuevaExhumacion,
      };
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw new InternalServerErrorException(
        'Error al crear la exhumación: ' + (error.message || error),
      );
    } finally {
      await queryRunner.release();
    }
  }

  //  Actualizar exhumación (incluye comprobante de pago)
  // async update(id: string, updateDto: UpdateExhumacionDto) {
  //   const exhumacion = await this.exhumacionRepository.findOne({
  //     where: { id_exhumacion: id },
  //   });
  //   if (!exhumacion) throw new NotFoundException('Exhumación no encontrada');

  //   if (updateDto.comprobante_pago) {
  //     const archivo =
  //       Array.isArray(updateDto.comprobante_pago) &&
  //       updateDto.comprobante_pago[0] &&
  //       (updateDto.comprobante_pago[0] as any).buffer
  //         ? (updateDto.comprobante_pago[0] as any).buffer
  //         : Buffer.from(updateDto.comprobante_pago as string, 'base64');

  //     exhumacion.comprobante_pago = archivo;
  //     exhumacion.estado_pago = EstadoExhumacion.FINALIZADO;
  //   }

  //   Object.assign(exhumacion, updateDto);
  //   return await this.exhumacionRepository.save(exhumacion);
  // }


  async update(
  id: string, 
  updateDto: UpdateExhumacionDto,
  comprobante?: Express.Multer.File[] // ← AGREGAR ESTO
) {
  const exhumacion = await this.exhumacionRepository.findOne({
    where: { id_exhumacion: id },
  });
  if (!exhumacion) throw new NotFoundException('Exhumación no encontrada');

  if (comprobante && comprobante[0]) { // ← MANEJAR EL ARCHIVO
    exhumacion.comprobante_pago = comprobante[0].buffer;
    exhumacion.estado_pago = EstadoExhumacion.FINALIZADO;
  }

  Object.assign(exhumacion, updateDto);
  return await this.exhumacionRepository.save(exhumacion);
}

  //  Obtener todas las exhumaciones
  async findAll() {
    return this.exhumacionRepository.find({
      relations: ['nichoOriginal', 'inhumacion'],
    });
  }

  //  Obtener una exhumación por ID
  async findOne(id: string) {
    const exhumacion = await this.exhumacionRepository.findOne({
      where: { id_exhumacion: id },
      relations: ['nichoOriginal', 'inhumacion'],
    });
    if (!exhumacion) throw new NotFoundException('Exhumación no encontrada');
    return exhumacion;
  }

  //  Buscar exhumaciones por cédula del fallecido
  async findByCedula(cedula: string) {
    const exhumaciones = await this.exhumacionRepository
      .createQueryBuilder('ex')
      .leftJoinAndSelect('ex.inhumacion', 'inh')
      .leftJoinAndSelect('inh.id_fallecido', 'per')
      .where('per.cedula = :cedula', { cedula })
      .getMany();

    if (!exhumaciones.length)
      throw new NotFoundException(
        'No se encontraron exhumaciones para esa cédula',
      );
    return exhumaciones;
  }

  //  Eliminar una exhumación
  async remove(id: string) {
    const exhumacion = await this.findOne(id);
    const inhumacionId = exhumacion.inhumacion?.id_inhumacion;

    await this.exhumacionRepository.remove(exhumacion);

    // Revertir el hueco a Ocupado si la exhumación lo liberó
    if (inhumacionId) {
      const inhumacion = await this.inhumacionRepository.findOne({
        where: { id_inhumacion: inhumacionId },
        relations: ['id_requisitos_inhumacion', 'id_requisitos_inhumacion.id_hueco_nicho', 'id_fallecido'],
      });

      if (inhumacion?.id_requisitos_inhumacion?.id_hueco_nicho) {
        const hueco = inhumacion.id_requisitos_inhumacion.id_hueco_nicho;
        hueco.estado = 'Ocupado';
        hueco.id_fallecido = inhumacion.id_fallecido;
        await this.dataSource.manager.save(hueco);
      }
    }

    return { mensaje: 'Exhumación eliminada y hueco revertido a Ocupado' };
  }

  //  Generar código único para exhumación
  private generarCodigoExhumacion(): string {
    const now = new Date();
    return `${Math.floor(100 + Math.random() * 900)}-${now.getFullYear()}-EXH`;
  }
}
