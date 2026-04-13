import { IsDateString, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegistrarPropietarioNichoDto {
  @IsString()
  @IsNotEmpty()
  tipoDocumento: string;

  @IsString()
  @IsNotEmpty()
  numeroDocumento: string;

  @IsString()
  @IsOptional()
  razon?: string;

  @IsDateString()
  @IsOptional()
  fechaAdquisicion?: string;
}