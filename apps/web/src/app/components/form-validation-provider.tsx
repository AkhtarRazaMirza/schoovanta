'use client';

import { useEffect, type ReactNode } from 'react';
import gsap from 'gsap';
import { MOTION_EASE, prefersReducedMotion } from '../lib/motion';

const ERROR_CLASS = 'schoovanta-field-error';
const SUMMARY_CLASS = 'schoovanta-form-error-summary';
let formSequence = 0;

function fieldLabel(field: HTMLElement): string {
  const control = field as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  const associatedLabels = (control as HTMLInputElement).labels;
  const label = associatedLabels?.[0] ?? field.closest('label');
  const labelCopy = label?.cloneNode(true) as HTMLElement | undefined;
  labelCopy?.querySelectorAll(`.${ERROR_CLASS}`).forEach((error) => error.remove());
  const text = labelCopy?.textContent?.replace(/\s+/g, ' ').trim();
  if (text) return text.replace(/\s*\*\s*$/, '').replace(/\s*\(required\)\s*$/i, '');
  const accessibleName = field.getAttribute('aria-label')?.trim();
  if (accessibleName) return accessibleName;
  const placeholder = field.getAttribute('placeholder')?.trim();
  if (placeholder) return placeholder;
  const name = field.getAttribute('name')?.replace(/\[\]/g, '').replace(/[_-]+/g, ' ');
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'this field';
}

function messageFor(field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): string {
  const label = fieldLabel(field);
  if (field.validity.valueMissing) {
    if (field instanceof HTMLSelectElement)
      return `Please select a value for ${label.toLowerCase()}.`;
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      return `Please confirm ${label.toLowerCase()}.`;
    }
    if (field instanceof HTMLInputElement && field.type === 'radio') {
      return `Please choose ${label.toLowerCase()}.`;
    }
    if (field instanceof HTMLInputElement && field.type === 'date') {
      return `Please select a date for ${label.toLowerCase()}.`;
    }
    return `Please enter ${label.toLowerCase()}.`;
  }
  if (field.validity.typeMismatch || field.validity.badInput) {
    return `Please enter a valid ${label.toLowerCase()}.`;
  }
  if (field.validity.tooShort || field.validity.tooLong) {
    return `Please check the length of ${label.toLowerCase()}.`;
  }
  if (field.validity.rangeUnderflow || field.validity.rangeOverflow) {
    return `Please enter a value within the allowed range for ${label.toLowerCase()}.`;
  }
  if (field.validity.stepMismatch) {
    return `Please enter a valid value for ${label.toLowerCase()}.`;
  }
  if (field.validity.patternMismatch) {
    return `Please use the required format for ${label.toLowerCase()}.`;
  }
  return field.validationMessage || `Please check ${label.toLowerCase()}.`;
}

function updateDateRanges(form: HTMLFormElement) {
  const dates = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="date"]'));
  const start = dates.find((field) => /start|from|begin/i.test(fieldLabel(field)));
  const end = dates.find((field) => /end|to|until/i.test(fieldLabel(field)));
  if (end) {
    end.setCustomValidity(
      start?.value && end.value && end.value < start.value
        ? 'The end date cannot be earlier than the start date.'
        : '',
    );
  }
}

function removeFieldError(field: HTMLElement) {
  const control = field as HTMLInputElement;
  const errorId = control.dataset.validationErrorId;
  if (errorId) document.getElementById(errorId)?.remove();
  delete control.dataset.validationErrorId;
  control.removeAttribute('aria-invalid');
  const describedBy = control.getAttribute('aria-describedby');
  if (describedBy && errorId) {
    const remaining = describedBy.split(/\s+/).filter((id) => id && id !== errorId);
    if (remaining.length) control.setAttribute('aria-describedby', remaining.join(' '));
    else control.removeAttribute('aria-describedby');
  }
  control.classList.remove('schoovanta-invalid-field');
}

function showFieldError(field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  const form = field.form;
  if (!form) return;
  removeFieldError(field);
  const errorId = `schoovanta-field-error-${++formSequence}`;
  const error = document.createElement('span');
  error.id = errorId;
  error.className = ERROR_CLASS;
  error.setAttribute('role', 'alert');
  error.textContent = messageFor(field);
  field.insertAdjacentElement('afterend', error);
  if (!prefersReducedMotion()) {
    gsap.fromTo(
      error,
      { opacity: 0, y: -4 },
      { opacity: 1, y: 0, duration: 0.18, ease: MOTION_EASE.out, clearProps: 'transform,opacity' },
    );
  }
  field.dataset.validationErrorId = errorId;
  field.setAttribute('aria-invalid', 'true');
  const describedBy = field.getAttribute('aria-describedby');
  field.setAttribute('aria-describedby', [describedBy, errorId].filter(Boolean).join(' '));
  field.classList.add('schoovanta-invalid-field');
}

function showSummary(form: HTMLFormElement, invalidFields: HTMLElement[]) {
  let summary = form.querySelector<HTMLElement>(`.${SUMMARY_CLASS}`);
  if (!summary) {
    summary = document.createElement('div');
    summary.className = SUMMARY_CLASS;
    summary.setAttribute('role', 'alert');
    summary.setAttribute('aria-live', 'assertive');
    form.insertBefore(summary, form.firstChild);
  }
  summary.replaceChildren();
  const heading = document.createElement('strong');
  heading.textContent =
    invalidFields.length === 1
      ? 'Please correct the field below.'
      : `Please correct the ${invalidFields.length} fields highlighted below.`;
  summary.append(heading);
  const list = document.createElement('ul');
  invalidFields.forEach((field) => {
    const item = document.createElement('li');
    item.textContent = messageFor(field as HTMLInputElement);
    list.append(item);
  });
  summary.append(list);
  if (!prefersReducedMotion()) {
    gsap.fromTo(
      summary,
      { opacity: 0, y: -6 },
      { opacity: 1, y: 0, duration: 0.22, ease: MOTION_EASE.out, clearProps: 'transform,opacity' },
    );
  }
}

export function FormValidationProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const prepareForms = (root: ParentNode) => {
      if (root instanceof HTMLFormElement) root.noValidate = true;
      root.querySelectorAll?.('form').forEach((form) => {
        (form as HTMLFormElement).noValidate = true;
      });
    };

    prepareForms(document);
    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        record.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) prepareForms(node);
        });
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const onSubmit = (event: Event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      updateDateRanges(form);
      const controls = Array.from(
        form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input:not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea',
        ),
      ).filter((field) => !field.disabled && field.willValidate);
      const invalidFields = controls.filter((field) => !field.validity.valid);
      if (!invalidFields.length) {
        form.querySelector(`.${SUMMARY_CLASS}`)?.remove();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      controls.forEach(removeFieldError);
      invalidFields.forEach(showFieldError);
      showSummary(form, invalidFields);
      invalidFields[0]?.focus();
    };

    const onFieldChange = (event: Event) => {
      const field = event.target;
      if (!(
        field instanceof HTMLInputElement ||
        field instanceof HTMLSelectElement ||
        field instanceof HTMLTextAreaElement
      ))
        return;
      const form = field.form;
      if (!form) return;
      updateDateRanges(form);
      const allControls = Array.from(
        form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input:not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea',
        ),
      );
      allControls.forEach((control) => {
        if (control.validity.valid) removeFieldError(control);
        else if (control.dataset.validationErrorId) showFieldError(control);
      });

      const invalidFields = Array.from(
        form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          'input:not([type="button"]):not([type="submit"]):not([type="reset"]), select, textarea',
        ),
      ).filter((control) => !control.disabled && control.willValidate && !control.validity.valid);
      const summary = form.querySelector<HTMLElement>(`.${SUMMARY_CLASS}`);
      if (!invalidFields.length) summary?.remove();
      else if (summary) showSummary(form, invalidFields);
    };

    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('input', onFieldChange, true);
    document.addEventListener('change', onFieldChange, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('input', onFieldChange, true);
      document.removeEventListener('change', onFieldChange, true);
    };
  }, []);

  return children;
}
