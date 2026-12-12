import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ApprovalCard,
  CounterTile,
  JobStatusBar,
  PartLines,
  PhotoCheck,
  PreVisitReport,
  ReplyEditor,
  RequestCard,
  ReviewCard,
  ShowcaseCard,
  ShowcaseSteps,
  StateBlock,
  StatusChip,
  appointmentTone,
  initialsOf,
  showcaseTone,
  starsOf,
  urgencyTone,
  type PartLine,
} from './index';

describe('@carpal/business-ui (PRV-GD-08)', () => {
  it('renders a status chip with the tone class', () => {
    render(<StatusChip label="New" tone={appointmentTone('requested')} />);
    expect(screen.getByText('New').className).toContain('cp-badge-signal');
  });

  it('gives the shared tones of appointment and showcase states', () => {
    expect(appointmentTone('completed')).toBe('success');
    expect(appointmentTone('cancelled')).toBe('danger');
    expect(appointmentTone('awaiting_parts')).toBe('accent');
    expect(appointmentTone('something_new')).toBe('neutral');
    expect(showcaseTone('live')).toBe('success');
    expect(showcaseTone('waiting_for_customer')).toBe('signal');
  });

  it('renders a counter tile as a link only when it has an address', () => {
    const { rerender } = render(<CounterTile label="New requests" value="3" alert="1 safety-critical" caption="Oldest waiting 11 h" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('1 safety-critical')).toBeTruthy();
    rerender(<CounterTile label="New requests" value="3" href="/fa/provider/requests" />);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/fa/provider/requests');
  });

  it('announces an error state and not an empty state', () => {
    const { rerender } = render(<StateBlock kind="error" title="Could not load" />);
    expect(screen.getByRole('status').textContent).toContain('Could not load');
    rerender(<StateBlock kind="empty" title="Nothing yet" />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('@carpal/business-ui PW3 components', () => {
  it('renders a request card with the safety mark and its link', () => {
    render(
      <RequestCard
        href="/en/provider/requests/a1"
        vehicle="BMW 320i (E90) 2012"
        subject="Front suspension noise"
        requester="Sara M."
        status={{ label: 'New', tone: 'signal' }}
        urgency={{
          label: 'Safety-critical',
          tone: urgencyTone('safety_critical'),
        }}
        safety="Safety-critical"
        when="Preferred: Thu 09:00–12:00"
        age="3 hours ago"
      />,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/en/provider/requests/a1');
    expect(link.className).toContain('is-safety');
    expect(screen.getByRole('note').textContent).toBe('Safety-critical');
    expect(urgencyTone('high')).toBe('signal');
    expect(urgencyTone('low')).toBe('neutral');
  });

  const words = {
    issue: 'What the customer says',
    symptoms: 'Symptoms',
    aiLabel: 'AI pre-visit summary',
    aiNote: 'Not a diagnosis.',
    triageNone: 'Triage: not provided',
    triageNoneText: 'No Help Me.',
    likely: 'Likely services',
    expectations: 'Note',
    history: 'Service history',
    historyNotShared: 'Not shared by customer',
    warnings: 'Warnings',
    focus: 'Focus',
    media: 'Photos and video',
  };
  const data = {
    issue: 'Knock over bumps',
    symptoms: [],
    triage: false,
    aiSummary: null,
    likely: [],
    expectations: null,
    history: null,
    previous: [],
    warnings: [],
    focus: [],
  };

  it('says "Triage: not provided" and "Not shared by customer" without triage and consent', () => {
    render(<PreVisitReport words={words} data={data} />);
    expect(screen.getByText('Triage: not provided')).toBeTruthy();
    expect(screen.getByText('Not shared by customer')).toBeTruthy();
    expect(screen.queryByText('AI pre-visit summary')).toBeNull();
  });

  it('labels the AI summary and shows the shared history and media slot', () => {
    render(
      <PreVisitReport
        words={words}
        data={{
          ...data,
          triage: true,
          aiSummary: 'Likely bushings.',
          history: 'Brakes 14 months ago.',
          previous: ['2025-08 · Brakes'],
        }}
        media={<span>photo</span>}
      />,
    );
    expect(screen.getByText('AI pre-visit summary')).toBeTruthy();
    expect(screen.getByText('Likely bushings.')).toBeTruthy();
    expect(screen.getByText('Brakes 14 months ago.')).toBeTruthy();
    expect(screen.getByText('photo')).toBeTruthy();
    expect(screen.queryByText('Triage: not provided')).toBeNull();
  });
});

describe('@carpal/business-ui PW4 components', () => {
  it('renders the job steps with the current one, its mark and the actions', () => {
    const onClick = vi.fn();
    render(
      <JobStatusBar
        label="Job progress"
        steps={[
          { key: 'confirmed', label: 'Booked' },
          { key: 'in_progress', label: 'In progress' },
          { key: 'completed', label: 'Completed' },
        ]}
        current={1}
        mark="Awaiting parts"
        actionsLabel="Update job"
        actions={[
          { key: 'in_progress', label: 'Start work', variant: 'primary', onClick },
          { key: 'cancelled', label: 'Cancel visit', variant: 'ghost', onClick: vi.fn(), disabled: true },
        ]}
      />,
    );
    const current = screen.getByText('In progress').closest('li')!;
    expect(current.getAttribute('aria-current')).toBe('step');
    expect(current.textContent).toContain('Awaiting parts');
    expect(screen.getByText('Booked').closest('li')!.className).toContain('is-done');
    fireEvent.click(screen.getByRole('button', { name: 'Start work' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: 'Cancel visit' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('group', { name: 'Update job' })).toBeTruthy();
  });

  it('edits part lines: add, type, remove', () => {
    let rows: PartLine[] = [];
    const words = {
      legend: 'Parts used',
      name: 'Part',
      partNumber: 'Part number',
      quantity: 'Qty',
      add: 'Add a part',
      remove: (n: number) => `Remove part ${n}`,
    };
    const onChange = (next: PartLine[]) => {
      rows = next;
      rerender(<PartLines rows={rows} onChange={onChange} words={words} />);
    };
    const { rerender } = render(<PartLines rows={rows} onChange={onChange} words={words} error={undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a part' }));
    expect(rows).toEqual([{ name: '', partNumber: '', quantity: '1' }]);
    fireEvent.change(screen.getByLabelText('Part number'), { target: { value: '31126776940' } });
    expect(rows[0]!.partNumber).toBe('31126776940');
    expect(screen.getByLabelText('Part number').getAttribute('dir')).toBe('ltr');
    fireEvent.click(screen.getByRole('button', { name: 'Remove part 1' }));
    expect(rows).toEqual([]);
    rerender(
      <PartLines rows={[{ name: '', partNumber: 'X', quantity: '1' }]} onChange={onChange} words={words} error="Each part needs a name" />,
    );
    expect(screen.getByRole('alert').textContent).toBe('Each part needs a name');
  });
});

describe('@carpal/business-ui PW5 components', () => {
  it('renders a review card with spoken stars, the label and the reply state', () => {
    render(
      <ReviewCard
        href="/en/provider/replies/reviews/r1"
        rating={4.6}
        ratingText="4.6"
        ratingLabel="5 of 5 stars"
        date="Sat"
        excerpt="Found the knock in ten minutes."
        lang="en"
        label={{ text: 'Verified visit', tone: 'success' }}
        meta="Sara M. · Suspension"
        reply={{ text: 'No reply yet · 2 days', tone: 'signal', attention: true }}
        marks={['Disputed by the business']}
      />,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/en/provider/replies/reviews/r1');
    expect(link.className).toContain('is-attention');
    expect(screen.getByRole('img', { name: '5 of 5 stars' }).textContent).toContain('★★★★★');
    expect(screen.getByText('Verified visit')).toBeTruthy();
    expect(screen.getByText('Disputed by the business').className).toContain('cp-badge-danger');
    expect(starsOf(2)).toBe('★★☆☆☆');
    expect(starsOf(9)).toBe('★★★★★');
  });

  it('edits a reply: tones ask for a draft, the AI label, the risk note, save and publish by a tap only', () => {
    const onTone = vi.fn();
    const onChange = vi.fn();
    const save = vi.fn();
    const publish = vi.fn();
    const words = {
      label: 'Your reply',
      aiLabel: 'AI draft — edit before publishing',
      tones: 'Tone',
      save: 'Save draft',
      publish: 'Publish reply',
    };
    const { rerender } = render(
      <ReplyEditor
        value="Thank you, Sara."
        onChange={onChange}
        maxLength={3000}
        counter="16 / 3,000"
        words={words}
        ai={{
          tones: [
            { key: 'friendly', label: 'Friendly' },
            { key: 'formal', label: 'Formal' },
          ],
          tone: 'friendly',
          onTone,
          busy: false,
          used: true,
        }}
        risk={{ text: 'No liability or legal sensitivity detected', alert: false }}
        save={{ onClick: save }}
        publish={{ onClick: publish }}
      />,
    );
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByText('AI draft — edit before publishing')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Friendly' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Formal' }));
    expect(onTone).toHaveBeenCalledWith('formal');
    const box = screen.getByRole('textbox');
    expect(box.getAttribute('aria-describedby')).toContain('-r');
    fireEvent.change(box, { target: { value: 'Thank you, Sara!' } });
    expect(onChange).toHaveBeenCalledWith('Thank you, Sara!');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Publish reply' }));
    expect(save).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    rerender(
      <ReplyEditor
        value=""
        onChange={onChange}
        maxLength={3000}
        counter="0 / 3,000"
        words={words}
        ai={null}
        error="Write your reply first"
        save={{ onClick: save, busy: true }}
        publish={{ onClick: publish }}
      />,
    );
    expect(screen.queryByText('AI draft — edit before publishing')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Tone' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Write your reply first');
    expect((screen.getByRole('button', { name: 'Publish reply' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('asks the approval question with the name, date and kind of work only, and the given answers', () => {
    const yes = vi.fn();
    render(
      <ApprovalCard
        question="Do you recognise this customer?"
        name="Hossein A."
        dateLine="Review written 18 Nov"
        work="Kind of work: Suspension"
        context="No CarPal appointment"
        rules={['A low rating is never a reason to say no.']}
        answersLabel="Your answer"
        answers={[
          { key: 'confirmed', label: 'Yes, this was our customer', variant: 'primary', onClick: yes },
          { key: 'rejected', label: "I don't recognise this customer", onClick: vi.fn(), disabled: true },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Do you recognise this customer?' })).toBeTruthy();
    expect(screen.getByText('HA')).toBeTruthy();
    const group = screen.getByRole('group', { name: 'Your answer' });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, this was our customer' }));
    expect(yes).toHaveBeenCalledTimes(1);
    expect(group.querySelectorAll('button')).toHaveLength(2);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(initialsOf('سارا مرادی')).toBe('سم');
    expect(initialsOf('reza')).toBe('R');
  });
});

describe('@carpal/business-ui PW7 components', () => {
  it('shows the showcase steps with the current one marked', () => {
    render(
      <ShowcaseSteps
        label="Showcase steps"
        steps={[
          { key: 'photos', label: 'Photos' },
          { key: 'check', label: 'Check' },
          { key: 'send', label: 'Send' },
        ]}
        current={1}
      />,
    );
    const list = screen.getByRole('list', { name: 'Showcase steps' });
    expect(list.querySelector('[aria-current="step"]')?.textContent).toBe('Check');
    expect(list.querySelectorAll('.is-done')).toHaveLength(1);
  });

  it('renders a showcase card with its cover, status and meta', () => {
    render(
      <ShowcaseCard
        href="/en/provider/photos/p1"
        title="Brake pads · Peugeot 206"
        coverUrl="https://cdn.example/t.jpg"
        status={{ text: 'Waiting for customer', tone: 'signal' }}
        meta="2 Nov · 4 photos"
        attention
      />,
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('/en/provider/photos/p1');
    expect(link.className).toContain('is-attention');
    expect(link.textContent).toContain('Waiting for customer');
    expect(link.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/t.jpg');
  });

  it('lets a flagged photo be blurred or kept, and picks the cover', () => {
    const onChoice = vi.fn();
    const onCover = vi.fn();
    render(
      <PhotoCheck
        src="https://cdn.example/a.jpg"
        alt="After photo 1"
        roleLabel="After"
        flag={{ text: 'Plate or face found', blurLabel: 'Blur', keepLabel: 'Keep', choice: 'blur', onChoice, name: 'flag-a' }}
        cover={{ label: 'Cover photo', name: 'cover', checked: false, onChange: onCover }}
      />,
    );
    expect(screen.getByRole('img', { name: 'After photo 1' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Blur' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Keep' }));
    expect(onChoice).toHaveBeenCalledWith('keep');
    fireEvent.click(screen.getByRole('radio', { name: 'Cover photo' }));
    expect(onCover).toHaveBeenCalled();
  });
});
