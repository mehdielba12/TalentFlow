import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { AreaChart, DonutChart, FunnelChart, chartScale, fillDays } from './charts';

describe('chart calculations', () => {
  it('fills missing UTC days and respects the exclusive upper bound', () => {
    expect(fillDays([{ day: '2026-10-02', count: 3 }], '2026-10-01', '2026-10-04')).toEqual([
      { day: '2026-10-01', count: 0 },
      { day: '2026-10-02', count: 3 },
      { day: '2026-10-03', count: 0 },
    ]);
  });
  it('defaults to thirty UTC calendar days, including today', () => {
    const days = fillDays([], '', '', new Date('2026-10-20T23:59:00Z'));
    expect(days).toHaveLength(30);
    expect(days[0].day).toBe('2026-09-21');
    expect(days.at(-1)).toEqual({ day: '2026-10-20', count: 0 });
  });
  it('handles one-sided ranges, leap days, invalid and empty ranges', () => {
    expect(fillDays([], '2024-02-28', '2024-03-02')).toHaveLength(3);
    expect(fillDays([], '2026-10-20', '', new Date('2026-10-20T10:00Z'))).toHaveLength(1);
    expect(fillDays([{ day: '2026-10-18', count: 2 }], '', '2026-10-20')).toHaveLength(2);
    expect(fillDays([], 'bad', '2026-10-20')).toEqual([]);
    expect(fillDays([], '2026-10-21', '2026-10-20')).toEqual([]);
  });
  it('always provides a nonzero scale and contains the largest value', () => {
    expect(chartScale(0)).toBe(1);
    expect(chartScale(NaN)).toBe(1);
    expect(chartScale(23)).toBe(30);
    expect(chartScale(0.4)).toBe(0.4);
  });
});

describe('interactive charts', () => {
  it('supports keyboard exploration and an accessible data table', async () => {
    await TestBed.configureTestingModule({ imports: [AreaChart] }).compileComponents();
    const fixture = TestBed.createComponent(AreaChart);
    fixture.componentRef.setInput('data', [
      { day: '2026-10-01', count: 2 },
      { day: '2026-10-02', count: 4 },
    ]);
    fixture.detectChanges();
    const target = fixture.nativeElement.querySelector('[tabindex]') as HTMLElement;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()?.count).toBe(4);
    expect(fixture.nativeElement.querySelectorAll('tbody tr')).toHaveLength(2);
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(fixture.componentInstance.selected()?.count).toBe(2);
  });
  it('highlights a donut segment without hiding its data', async () => {
    await TestBed.configureTestingModule({ imports: [DonutChart] }).compileComponents();
    const fixture = TestBed.createComponent(DonutChart);
    fixture.componentRef.setInput('data', [
      { status: 'Received', count: 3 },
      { status: 'Hired', count: 1 },
    ]);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.total()).toBe(4);
    expect(fixture.nativeElement.querySelectorAll('.chart-dim')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('[aria-pressed="true"]')).toBeTruthy();
  });
  it('renders an empty funnel without invalid geometry', async () => {
    await TestBed.configureTestingModule({ imports: [FunnelChart] }).compileComponents();
    const fixture = TestBed.createComponent(FunnelChart);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Aucune donnée');
    expect(fixture.componentInstance.width(0)).toBe(0);
  });
});
