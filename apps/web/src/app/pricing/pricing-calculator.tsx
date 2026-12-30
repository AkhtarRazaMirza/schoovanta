'use client';

import { useEffect, useId, useRef, useState } from 'react';
import gsap from 'gsap';
import { prefersReducedMotion } from '../lib/motion';
import styles from './pricing.module.css';

const MONTHLY_RATE = 12;
const YEARLY_RATE = 50;
const MIN_STUDENTS = 1;
const MAX_INPUT_STUDENTS = 10000;
const MAX_SLIDER_STUDENTS = 2000;
const PRESET_COUNTS = [150, 300, 500, 1000];

function formatInr(amount: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function PricingCalculator() {
  const inputId = useId();
  const sliderId = useId();
  const [studentCount, setStudentCount] = useState<number>(250);
  const [rawInput, setRawInput] = useState<string>('250');
  const [inputWarning, setInputWarning] = useState<string>('');

  const monthlyValueRef = useRef<HTMLElement>(null);
  const yearlyValueRef = useRef<HTMLElement>(null);
  const savingsValueRef = useRef<HTMLElement>(null);
  const monthlyAnnualNoteRef = useRef<HTMLElement>(null);

  const monthlyTotal = studentCount * MONTHLY_RATE;
  const yearlyTotal = studentCount * YEARLY_RATE;
  const annualSavings = monthlyTotal * 12 - yearlyTotal;

  const animatedRef = useRef({
    monthlyTotal,
    yearlyTotal,
    annualSavings,
  });

  useEffect(() => {
    if (prefersReducedMotion()) {
      animatedRef.current = { monthlyTotal, yearlyTotal, annualSavings };
      if (monthlyValueRef.current) monthlyValueRef.current.textContent = formatInr(monthlyTotal);
      if (yearlyValueRef.current) yearlyValueRef.current.textContent = formatInr(yearlyTotal);
      if (savingsValueRef.current) savingsValueRef.current.textContent = formatInr(annualSavings);
      if (monthlyAnnualNoteRef.current) {
        monthlyAnnualNoteRef.current.textContent = formatInr(monthlyTotal * 12);
      }
      return;
    }

    const tween = gsap.to(animatedRef.current, {
      monthlyTotal,
      yearlyTotal,
      annualSavings,
      duration: 0.28,
      ease: 'power2.out',
      onUpdate: () => {
        const roundedMonthly = Math.round(animatedRef.current.monthlyTotal);
        if (monthlyValueRef.current) {
          monthlyValueRef.current.textContent = formatInr(roundedMonthly);
        }
        if (yearlyValueRef.current) {
          yearlyValueRef.current.textContent = formatInr(
            Math.round(animatedRef.current.yearlyTotal),
          );
        }
        if (savingsValueRef.current) {
          savingsValueRef.current.textContent = formatInr(
            Math.round(animatedRef.current.annualSavings),
          );
        }
        if (monthlyAnnualNoteRef.current) {
          monthlyAnnualNoteRef.current.textContent = formatInr(roundedMonthly * 12);
        }
      },
    });

    return () => {
      tween.kill();
    };
  }, [monthlyTotal, yearlyTotal, annualSavings]);

  function applyStudentCount(next: number) {
    const clamped = Math.min(MAX_INPUT_STUDENTS, Math.max(MIN_STUDENTS, Math.round(next)));
    setStudentCount(clamped);
    setRawInput(String(clamped));
    setInputWarning('');
  }

  function handleNumberChange(value: string) {
    setRawInput(value);
    if (value.trim() === '') {
      setInputWarning('Enter at least 1 student to calculate an estimate.');
      return;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
      setInputWarning('Enter a whole number of students.');
      return;
    }
    if (parsed < MIN_STUDENTS) {
      setStudentCount(MIN_STUDENTS);
      setInputWarning('Minimum student count is 1.');
      return;
    }
    if (parsed > MAX_INPUT_STUDENTS) {
      setStudentCount(MAX_INPUT_STUDENTS);
      setInputWarning(
        `Calculator estimates up to ${MAX_INPUT_STUDENTS.toLocaleString('en-IN')} students.`,
      );
      return;
    }
    setStudentCount(parsed);
    setInputWarning('');
  }

  function handleNumberBlur() {
    if (
      rawInput.trim() === '' ||
      Number(rawInput) < MIN_STUDENTS ||
      !Number.isFinite(Number(rawInput))
    ) {
      applyStudentCount(studentCount);
    } else if (Number(rawInput) > MAX_INPUT_STUDENTS) {
      applyStudentCount(MAX_INPUT_STUDENTS);
    } else {
      applyStudentCount(Number(rawInput));
    }
  }

  return (
    <section className={styles.section} aria-labelledby="pricing-calculator-heading">
      <div className={styles.sectionHead}>
        <div className={styles.sectionHeadText}>
          <span className={styles.kicker}>COST ESTIMATOR</span>
          <h2 id="pricing-calculator-heading">Estimate pricing for your school size.</h2>
          <p>
            Adjust the student count to compare monthly billing against yearly billing and see your
            estimated annual savings.
          </p>
        </div>
      </div>

      <div className={styles.calculatorShell} data-pricing-motion="calculator">
        <div className={styles.calculatorInputArea}>
          <div className={styles.calculatorFieldHead}>
            <label htmlFor={inputId}>Number of students</label>
            <input
              id={inputId}
              className={styles.studentNumberInput}
              type="number"
              inputMode="numeric"
              min={MIN_STUDENTS}
              max={MAX_INPUT_STUDENTS}
              step={1}
              value={rawInput}
              onChange={(event) => handleNumberChange(event.target.value)}
              onBlur={handleNumberBlur}
              aria-describedby="calculator-estimate-disclosure"
            />
          </div>

          <div className={styles.sliderWrap}>
            <label className={styles.srOnly} htmlFor={sliderId}>
              Adjust student count slider
            </label>
            <input
              id={sliderId}
              className={styles.rangeSlider}
              type="range"
              min={MIN_STUDENTS}
              max={MAX_SLIDER_STUDENTS}
              step={1}
              value={Math.min(studentCount, MAX_SLIDER_STUDENTS)}
              onChange={(event) => applyStudentCount(Number(event.target.value))}
              aria-valuetext={`${studentCount.toLocaleString('en-IN')} students`}
            />
            <div className={styles.sliderScale}>
              <span>1 student</span>
              <span>500</span>
              <span>1,000</span>
              <span>2,000+</span>
            </div>
          </div>

          <div className={styles.presetRow} role="group" aria-label="Typical school sizes">
            <span className={styles.presetLabel}>Quick sizes:</span>
            {PRESET_COUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`${styles.presetButton} ${studentCount === preset ? styles.presetButtonActive : ''}`}
                onClick={() => applyStudentCount(preset)}
              >
                {preset.toLocaleString('en-IN')} students
              </button>
            ))}
          </div>

          <div className={styles.calculatorInputErrorSlot} aria-live="polite">
            {inputWarning ? (
              <p className={styles.calculatorInputError} role="status">
                {inputWarning}
              </p>
            ) : null}
          </div>

          <p id="calculator-estimate-disclosure" className={styles.calculatorEstimateNote}>
            Estimates only, calculated from the proposed rates of ₹12 per student per month and ₹50
            per student per year. Taxes, onboarding terms, and student-counting rules are confirmed
            with the Schoovanta team.
          </p>
        </div>

        <div className={styles.calculatorResults} aria-live="polite" aria-atomic="true">
          <div className={styles.calcResultCard}>
            <div className={styles.calcResultMeta}>
              <span>Selected student count</span>
              <small>Active calculation basis</small>
            </div>
            <strong className={styles.calcResultValue}>
              {studentCount.toLocaleString('en-IN')}
            </strong>
          </div>

          <div className={styles.calcResultCard}>
            <div className={styles.calcResultMeta}>
              <span>Monthly estimated cost</span>
              <small>
                {studentCount.toLocaleString('en-IN')} × ₹12/month (
                <span ref={monthlyAnnualNoteRef}>{formatInr(monthlyTotal * 12)}</span>/year)
              </small>
            </div>
            <strong ref={monthlyValueRef} className={styles.calcResultValue}>
              {formatInr(monthlyTotal)}
            </strong>
          </div>

          <div className={styles.calcResultCard}>
            <div className={styles.calcResultMeta}>
              <span>Yearly estimated cost</span>
              <small>{studentCount.toLocaleString('en-IN')} × ₹50/year</small>
            </div>
            <strong ref={yearlyValueRef} className={styles.calcResultValue}>
              {formatInr(yearlyTotal)}
            </strong>
          </div>

          <div className={`${styles.calcResultCard} ${styles.calcResultCardSavings}`}>
            <div className={styles.calcResultMeta}>
              <span>Estimated annual savings with yearly</span>
              <small>(Monthly × 12) − Yearly · ~65.3% saved</small>
            </div>
            <strong ref={savingsValueRef} className={styles.calcResultValue}>
              {formatInr(annualSavings)}
            </strong>
          </div>
        </div>
      </div>
    </section>
  );
}
