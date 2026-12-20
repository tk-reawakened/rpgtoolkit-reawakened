// Darren boss win handler.
demo_boss_darren_cleared = 1
demo_mascot_recovered = 1
quest_main_stage = 3
quest_main_objective$ = "Take the school mascot back to the High School display room in Hometown."
phone_msg_count = 5
phone_msg_5_from$ = "Destiny"
phone_msg_5_text$ = "amazing!! bring the mascot back to the school display room"
giveitem("mascot-trophy.itm")
mediaplay("sfx/demo-quest.wav", { track: "sfx", loop: 0 })
eraseitem("darren-npc.itm")
mwin("Darren: Fine! Take the trophy! The cape is non-refundable anyway.")
mwin("Recovered the Main MacGuffin!")
wait()
mwincls()
