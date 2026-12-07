import { generateParticipantMessage } from "@/lib/ai/service";
import { withGreetingTestCard } from "./test-card.fixture";

describe("AI draft naturalness", () => {
  it("cleans aggressive punctuation from user fragments", () => withGreetingTestCard(async (cardId) => {
    const result = await generateParticipantMessage({
      cardId,
      recipientName: "Анидовна",
      occasionText: "собираем открытку для любимого воспитателя группы",
      draftNotes:
        "!Хочу пожелать любви, радости! Ценю доброту и заботу! Рядом с вами спокойно и тепло!",
      style: "humor",
      messageLimit: 240
    });

    const text = result.variants.map((item) => item.text).join(" ");
    expect(text).not.toContain("!");
    expect(text).toContain("любви");
  }));

  it("does not insert negative personal detail into the final text", () => withGreetingTestCard(async (cardId) => {
    const result = await generateParticipantMessage({
      cardId,
      recipientName: "Анидовна",
      occasionText: "собираем открытку в благодарность за заботу о детях",
      draftNotes: "Хочу пожелать спокойствия. Умеет очень громко кричать. Ценю доброту и заботу.",
      style: "humor",
      messageLimit: 240
    });

    const text = result.variants.map((item) => item.text).join(" ").toLowerCase();
    expect(text).not.toContain("крич");
  }));

  it("does not produce broken wish constructions", () => withGreetingTestCard(async (cardId) => {
    const result = await generateParticipantMessage({
      cardId,
      recipientName: "Анидовна",
      occasionText: "за выпускной",
      draftNotes: "Будь такой же доброй, умной, справедливой. Ценю вашу поддержку и тепло.",
      style: "respectful",
      messageLimit: 240
    });

    const text = result.variants.map((item) => item.text).join(" ");
    expect(text).not.toContain("Пусть будь");
    expect(text).not.toContain("по поводу за выпускной");
  }));

  it("produces different drafts for repeated generations on the same card", () => withGreetingTestCard(async (cardId) => {
    const first = await generateParticipantMessage({
      cardId,
      recipientName: "Анна",
      occasionText: "собираем открытку от команды продукта",
      draftNotes:
        "Хочу пожелать радости и здоровья. Очень ценю твою надежность и то, как приятно с тобой работать.",
      style: "warm-simple",
      messageLimit: 240
    });

    const second = await generateParticipantMessage({
      cardId,
      recipientName: "Анна",
      occasionText: "собираем открытку от команды продукта",
      draftNotes:
        "Хочу пожелать радости и здоровья. Очень ценю твою надежность и то, как приятно с тобой работать.",
      style: "warm-simple",
      messageLimit: 240
    });

    const firstJoined = first.variants.map((item) => item.text).join(" ");
    const secondJoined = second.variants.map((item) => item.text).join(" ");

    expect(firstJoined).not.toBe(secondJoined);
  }));
});
