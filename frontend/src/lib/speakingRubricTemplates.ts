import type { BlueprintRubricDto, RubricBandDescriptor } from '@/types/mf04V3.types'
import type { BloomLevel, RubricDraft } from '@/types/rubric.types'

const RANGE_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Has a good command of a broad range of language allowing them to select a formulation to express themselves clearly in an appropriate style without having to restrict what they want to say.',
  },
  { band: '9', descriptor: 'Performance shares features of Bands 8 and 10' },
  {
    band: '8',
    descriptor:
      'Has a sufficient range of language to be able to give clear descriptions, express viewpoints on most general topics, without much conspicuous searching for words, using some complex sentence forms to do so.',
  },
  { band: '7', descriptor: 'Performance shares features of Bands 6 and 8' },
  {
    band: '6',
    descriptor:
      'Has enough language to get by, with sufficient vocabulary to express themselves with some hesitation and circum-locutions on familiar topics.',
  },
  { band: '5', descriptor: 'Performance shares features of Bands 4 and 6' },
  {
    band: '4',
    descriptor:
      'Uses basic sentence patterns with memorised phrases, groups of a few words and formulae in order to communicate limited information in simple everyday situations.',
  },
  { band: '3', descriptor: 'Performance shares features of Bands 2 and 4' },
  {
    band: '2',
    descriptor:
      'Has a very basic repertoire of words and simple phrases related to personal details and particular concrete situations.',
  },
  { band: '<2', descriptor: 'Says (almost) nothing' },
]

const ACCURACY_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Consistently maintains a high degree of grammatical accuracy; errors are rare, difficult to spot and generally corrected when they do occur.',
  },
  { band: '9', descriptor: 'Performance shares features of Bands 8 and 10' },
  {
    band: '8',
    descriptor:
      'Shows a relatively high degree of grammatical control. Does not make errors which cause misunderstanding, and can correct most of their mistakes.',
  },
  { band: '7', descriptor: 'Performance shares features of Bands 6 and 8' },
  {
    band: '6',
    descriptor:
      'Uses reasonably accurately a repertoire of frequently used "routines" and patterns associated with more predictable situations.',
  },
  { band: '5', descriptor: 'Performance shares features of Bands 4 and 6' },
  {
    band: '4',
    descriptor:
      'Uses some simple structures correctly, but still systematically makes basic mistakes.',
  },
  { band: '3', descriptor: 'Performance shares features of Bands 2 and 4' },
  {
    band: '2',
    descriptor:
      'Shows only limited control of a few simple grammatical structures and sentence patterns in a memorised repertoire.',
  },
  { band: '<2', descriptor: 'Says (almost) nothing' },
]

const FLUENCY_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor: 'Can express themselves fluently and spontaneously, almost effortlessly.',
  },
  { band: '9', descriptor: 'Performance shares features of Bands 8 and 10' },
  {
    band: '8',
    descriptor:
      'Can produce stretches of language with a fairly even tempo; although they can be hesitant as they search for patterns and expressions, there are few noticeably long pauses.',
  },
  { band: '7', descriptor: 'Performance shares features of Bands 6 and 8' },
  {
    band: '6',
    descriptor:
      'Can keep going comprehensibly, even though pausing for grammatical and lexical planning and repair is very evident, especially in longer stretches of free production.',
  },
  { band: '5', descriptor: 'Performance shares features of Bands 4 and 6' },
  {
    band: '4',
    descriptor:
      'Can make themselves understood in very short utterances, even though pauses, false starts and reformulation are very evident.',
  },
  { band: '3', descriptor: 'Performance shares features of Bands 2 and 4' },
  {
    band: '2',
    descriptor:
      'Can manage very short, isolated, mainly pre-packaged utterances, with much pausing to search for expressions, to articulate less familiar words, and to repair communication.',
  },
  { band: '<2', descriptor: 'Says (almost) nothing' },
]

const COHERENCE_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Can produce clear, smoothly-flowing, well-structured speech, showing controlled use of organisational patterns, connectors and cohesive devices.',
  },
  { band: '9', descriptor: 'Performance shares features of Bands 8 and 10' },
  {
    band: '8',
    descriptor:
      'Can use a limited number of cohesive devices to link their utterances into clear, coherent discourse, though there may be some "jumpiness" in a long contribution.',
  },
  { band: '7', descriptor: 'Performance shares features of Bands 6 and 8' },
  {
    band: '6',
    descriptor:
      'Can link a series of shorter, discrete simple elements into a connected, linear sequence of points.',
  },
  { band: '5', descriptor: 'Performance shares features of Bands 4 and 6' },
  {
    band: '4',
    descriptor:
      'Can link groups of words with simple connectors like "and", "but" and "because".',
  },
  { band: '3', descriptor: 'Performance shares features of Bands 2 and 4' },
  {
    band: '2',
    descriptor:
      'Can link words or groups of words with very basic linear connectors like "and" or "then".',
  },
  { band: '<2', descriptor: 'Says (almost) nothing' },
]

const INTERACTION_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Can select a suitable phrase from a readily available range of discourse functions to preface their remarks in order to get or to keep the floor and to relate their own contributions skilfully to those of their interlocutor.',
  },
  { band: '9', descriptor: 'Performance shares features of Bands 8 and 10' },
  {
    band: '8',
    descriptor:
      'Can initiate discourse, take their turn when appropriate and end conversation when they need to, though they may not always do this elegantly. Can help the discussion along on familiar ground confirming comprehension, inviting others in, etc.',
  },
  { band: '7', descriptor: 'Performance shares features of Bands 6 and 8' },
  {
    band: '6',
    descriptor:
      'Can initiate, maintain and close simple face-to-face conversation on topics that are familiar or of personal interest. Can repeat back part of what someone has said to confirm mutual understanding.',
  },
  { band: '5', descriptor: 'Performance shares features of Bands 4 and 6' },
  {
    band: '4',
    descriptor:
      'Can answer questions and respond to simple statements. Can indicate when they are following but is rarely able to understand enough to keep conversation going of their own accord.',
  },
  { band: '3', descriptor: 'Performance shares features of Bands 2 and 4' },
  {
    band: '2',
    descriptor:
      'Can ask and answer questions about personal details. Can interact in a simple way but communication is totally dependent on repetition, rephrasing and repair.',
  },
  { band: '<2', descriptor: 'Says (almost) nothing' },
]

export function buildMonologueSpeakingBlueprintRubric(): BlueprintRubricDto {
  return {
    id: null,
    name: 'Speaking Rubric - Monologue (4 tiêu chí)',
    description: 'Barem chấm nói độc thoại chuẩn CEFR (Range, Accuracy, Fluency, Coherence — 2.50đ × 4).',
    totalMaxScore: 10,
    criteria: [
      {
        id: null,
        criterionName: 'Range',
        description: RANGE_BANDS[0].descriptor,
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 1,
        bandDescriptors: RANGE_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Accuracy',
        description: ACCURACY_BANDS[0].descriptor,
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 2,
        bandDescriptors: ACCURACY_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Fluency',
        description: FLUENCY_BANDS[0].descriptor,
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 3,
        bandDescriptors: FLUENCY_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Coherence',
        description: COHERENCE_BANDS[0].descriptor,
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 4,
        bandDescriptors: COHERENCE_BANDS.map((b) => ({ ...b })),
      },
    ],
  }
}

export function buildInteractiveSpeakingBlueprintRubric(): BlueprintRubricDto {
  return {
    id: null,
    name: 'Speaking Rubric - Interactive (5 tiêu chí)',
    description:
      'Barem chấm nói tương tác chuẩn CEFR (Range, Accuracy, Fluency, Coherence, Interaction — 2.00đ × 5).',
    totalMaxScore: 10,
    criteria: [
      {
        id: null,
        criterionName: 'Range',
        description: RANGE_BANDS[0].descriptor,
        maxScore: 2,
        weight: 0.2,
        bloomLevel: null,
        orderIndex: 1,
        bandDescriptors: RANGE_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Accuracy',
        description: ACCURACY_BANDS[0].descriptor,
        maxScore: 2,
        weight: 0.2,
        bloomLevel: null,
        orderIndex: 2,
        bandDescriptors: ACCURACY_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Fluency',
        description: FLUENCY_BANDS[0].descriptor,
        maxScore: 2,
        weight: 0.2,
        bloomLevel: null,
        orderIndex: 3,
        bandDescriptors: FLUENCY_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Coherence',
        description: COHERENCE_BANDS[0].descriptor,
        maxScore: 2,
        weight: 0.2,
        bloomLevel: null,
        orderIndex: 4,
        bandDescriptors: COHERENCE_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Interaction',
        description: INTERACTION_BANDS[0].descriptor,
        maxScore: 2,
        weight: 0.2,
        bloomLevel: null,
        orderIndex: 5,
        bandDescriptors: INTERACTION_BANDS.map((b) => ({ ...b })),
      },
    ],
  }
}

const WRITING_TASK_RESPONSE_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Fully addresses both advantages and disadvantages within the target word range (~150-180 words) with clear, well-developed, and relevant supporting examples.',
  },
  {
    band: '8',
    descriptor:
      'Addresses both sides clearly with relevant ideas and appropriate length, though one side may be slightly more developed than the other.',
  },
  {
    band: '6',
    descriptor:
      'Covers the prompt adequately with identifiable points on both sides, but some explanations remain general or slightly repetitive.',
  },
  {
    band: '4',
    descriptor:
      'Partially addresses the prompt, covers only one side well, or falls noticeably short of the expected word count.',
  },
  {
    band: '2',
    descriptor: 'Minimally related to the topic with very few intelligible ideas.',
  },
  { band: '<2', descriptor: 'Off-topic or writes (almost) nothing.' },
]

const WRITING_COHERENCE_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Clear two-paragraph structure with strong topic sentences, logical progression, and natural, varied cohesive devices.',
  },
  {
    band: '8',
    descriptor:
      'Well-organized into two paragraphs with logical flow and effective linking expressions, with only minor mechanical transitions.',
  },
  {
    band: '6',
    descriptor:
      'Generally coherent paragraphing with basic connectors, though transitions between some sentences feel abrupt or repetitive.',
  },
  {
    band: '4',
    descriptor:
      'Weak paragraph boundaries or unclear idea progression; relies heavily on very simple linkers ("and", "but", "so").',
  },
  {
    band: '2',
    descriptor: 'Disconnected sentences with little observable organization.',
  },
  { band: '<2', descriptor: 'No coherent structure or writes (almost) nothing.' },
]

const WRITING_LEXICAL_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Wide, precise range of topic-appropriate vocabulary and natural collocations with virtually error-free spelling.',
  },
  {
    band: '8',
    descriptor:
      'Sufficient academic and everyday vocabulary with accurate word choice and rare minor spelling slips that do not impede clarity.',
  },
  {
    band: '6',
    descriptor:
      'Adequate vocabulary to express main ideas, with some repetition, awkward collocations, or occasional spelling errors.',
  },
  {
    band: '4',
    descriptor:
      'Limited, repetitive word choice with frequent spelling or word-form mistakes that occasionally strain comprehension.',
  },
  {
    band: '2',
    descriptor: 'Very basic isolated words with frequent errors that obscure meaning.',
  },
  { band: '<2', descriptor: 'Insufficient vocabulary or writes (almost) nothing.' },
]

const WRITING_GRAMMAR_BANDS: RubricBandDescriptor[] = [
  {
    band: '10',
    descriptor:
      'Uses a wide variety of complex and simple sentence structures accurately with consistent tense, agreement, and punctuation control.',
  },
  {
    band: '8',
    descriptor:
      'Mixes simple and complex sentences effectively; occasional minor grammatical or punctuation slips never obscure meaning.',
  },
  {
    band: '6',
    descriptor:
      'Produces mostly accurate simple sentences and attempts complex structures with noticeable but non-blocking grammatical errors.',
  },
  {
    band: '4',
    descriptor:
      'Relies mainly on basic sentence patterns with frequent tense, agreement, or punctuation errors affecting clarity.',
  },
  {
    band: '2',
    descriptor: 'Severe and persistent grammatical errors make most sentences difficult to follow.',
  },
  { band: '<2', descriptor: 'No usable sentence control or writes (almost) nothing.' },
]

export function buildPenWritingBlueprintRubric(): BlueprintRubricDto {
  return {
    id: null,
    name: 'Writing Rubric - PEN 2 Paragraphs (4 tiêu chí)',
    description:
      'Đánh giá bài viết học thuật 2 đoạn (~150-180 từ) theo 4 tiêu chí Writing chuẩn thang 10.00 (không chấm phát âm).',
    totalMaxScore: 10,
    criteria: [
      {
        id: null,
        criterionName: 'Task Response & Argument Balance',
        description:
          'Addresses both advantages and disadvantages completely with clear supporting examples within the word range.',
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 1,
        bandDescriptors: WRITING_TASK_RESPONSE_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Coherence, Cohesion & Paragraphing',
        description:
          'Logical two-paragraph organization with clear topic sentences and smooth linking expressions.',
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 2,
        bandDescriptors: WRITING_COHERENCE_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Lexical Resource & Collocations',
        description: 'Appropriate academic/topic vocabulary, precise word choice, and accurate spelling.',
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 3,
        bandDescriptors: WRITING_LEXICAL_BANDS.map((b) => ({ ...b })),
      },
      {
        id: null,
        criterionName: 'Grammatical Range & Accuracy',
        description:
          'Varied sentence structures with accurate tense, subject-verb agreement, and punctuation.',
        maxScore: 2.5,
        weight: 0.25,
        bloomLevel: null,
        orderIndex: 4,
        bandDescriptors: WRITING_GRAMMAR_BANDS.map((b) => ({ ...b })),
      },
    ],
  }
}

export function blueprintRubricToDraft(
  rubric: BlueprintRubricDto,
  fallbackBloom: BloomLevel = 'Apply',
): RubricDraft {
  return {
    name: rubric.name,
    description: rubric.description ?? '',
    totalMaxScore: rubric.totalMaxScore || 10,
    criteria: rubric.criteria.map((c, idx) => ({
      criterionName: c.criterionName,
      description: c.description ?? '',
      maxScore: c.maxScore,
      weight: c.weight || Math.round((c.maxScore / 10) * 10000) / 10000,
      bloomLevel: c.bloomLevel ?? fallbackBloom,
      orderIndex: c.orderIndex || idx + 1,
      bandDescriptorsJson:
        c.bandDescriptors && c.bandDescriptors.length > 0
          ? JSON.stringify(c.bandDescriptors)
          : null,
    })),
  }
}
