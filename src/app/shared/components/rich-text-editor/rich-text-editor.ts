import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  OnDestroy,
  ViewChild,
  ViewEncapsulation,
  forwardRef,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import Quill from 'quill';

/**
 * Rich text field (bold, italic, headings, lists, links) for reactive forms.
 * The value is HTML, or '' when the editor is empty. Whoever shows the HTML must sanitize it.
 */
@Component({
  selector: 'app-rich-text-editor',
  standalone: true,
  template: `
    <label class="rte-label">{{ label }}</label>
    <div class="rte-host" [style.--rte-min-height]="minHeight + 'px'"><div #editor></div></div>
  `,
  styles: `
    app-rich-text-editor {
      display: block;
      margin-bottom: 1rem;
    }
    .rte-label {
      display: block;
      margin-bottom: 4px;
      font-size: 12px;
      color: rgba(0, 0, 0, 0.6);
    }
    .rte-host .ql-container {
      min-height: var(--rte-min-height, 150px);
      font-size: 14px;
    }
    .rte-host .ql-editor {
      min-height: var(--rte-min-height, 150px);
    }
  `,
  encapsulation: ViewEncapsulation.None,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => RichTextEditorComponent), multi: true },
  ],
})
export class RichTextEditorComponent implements AfterViewInit, OnDestroy, ControlValueAccessor {
  @Input() label = '';
  @Input() placeholder = '';
  @Input() minHeight = 150;
  @ViewChild('editor', { static: true }) private editorEl!: ElementRef<HTMLElement>;

  private quill?: Quill;
  private value = '';
  private disabled = false;
  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};

  ngAfterViewInit() {
    this.quill = new Quill(this.editorEl.nativeElement, {
      theme: 'snow',
      placeholder: this.placeholder,
      modules: {
        toolbar: [
          [{ header: [2, 3, false] }],
          ['bold', 'italic', 'underline'],
          [{ list: 'ordered' }, { list: 'bullet' }],
          ['link'],
          ['clean'],
        ],
      },
    });
    this.show(this.value);
    this.quill.enable(!this.disabled);

    this.quill.on('text-change', (_delta, _old, source) => {
      if (source !== 'user') return;
      this.value = this.html();
      this.onChange(this.value);
    });
    this.quill.on('selection-change', (range) => {
      if (!range) this.onTouched();
    });
  }

  ngOnDestroy() {
    this.quill = undefined;
  }

  writeValue(value: string | null): void {
    this.value = value ?? '';
    if (this.quill) this.show(this.value);
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled = disabled;
    this.quill?.enable(!disabled);
  }

  private show(html: string) {
    this.quill!.setContents(this.quill!.clipboard.convert({ html }), 'silent');
  }

  private html(): string {
    return this.quill!.getText().trim() ? this.quill!.root.innerHTML : '';
  }
}
