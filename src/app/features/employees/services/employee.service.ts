import { Injectable } from '@angular/core';
import { BaseService } from '../../../core/services/base.service';
import { Employee } from '../models/employee.model';

@Injectable({ providedIn: 'root' })
export class EmployeeService extends BaseService<Employee> {
  constructor() {
    super('employees');
  }
}
