import { Controller, Get } from '@nestjs/common';
import { DEPARTMENTS } from '../matching/departments.js';
import { CATEGORIES } from './categories.js';

@Controller()
export class CategoriesController {
  @Get('categories')
  categories() {
    return CATEGORIES.map(({ id, name, description }) => ({
      id,
      name,
      description,
    }));
  }

  @Get('departments')
  departments() {
    return DEPARTMENTS;
  }
}
